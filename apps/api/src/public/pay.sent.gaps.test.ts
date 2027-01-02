import { addDays, lagosTodayIso, TRANSFER_NOTICE_WORDS as T } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { env } from '@/env'
import {
  type PayWorld,
  payWorld,
  receiptsOf,
} from '@/modules/finance/paystack/money/pay.test-world'
import { withRollback } from '@/test/db'

// B3a gaps on the payment page: what the notice names, what other sales never see, and the
// coordinator's decisions 1 and 6.

const T120 = { timeout: 120_000 }

const send = (w: PayWorld, token: string, f: Record<string, string> = {}) =>
  w.app.request(`/pay/${token}/sent`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: env.WEB_ORIGIN },
    body: new URLSearchParams({
      amount: '2,479,167.00',
      sentOn: lagosTodayIso(),
      bankReference: '',
      ...f,
    }).toString(),
  })

const statuses = async (tx: DbOrTx, organizationId: string) =>
  (
    await tx.execute<{ status: string }>(
      sql`select status::text as status from transfer_notices
        where organization_id = ${organizationId}`,
    )
  ).rows.map((r) => r.status)

const page = (tx: DbOrTx) => payWorld(tx, { page: true })
const get = async (w: PayWorld, path: string) => (await w.app.request(path)).text()

describe('the notice and the page', T120, () => {
  it('shows one sale’s notices on its own link only, never the same buyer’s other sale', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const other = await w.sell('A-03', w.adaeze.id)
      const token = await w.tokenOf()
      await send(w, token, { amount: '123456.00' })
      expect(await get(w, `/pay/${token}`)).toContain('123,456.00')
      const theirs = await get(w, `/pay/${await w.tokenOf(other)}?sent=1`)
      expect(theirs).not.toContain('123,456.00')
      expect(theirs).not.toContain('Thank you.')
    }))

  it('names the bank details the buyer saw, not ones changed before they pressed (rule 8)', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      const seen = await get(w, `/pay/${token}`)
      const old = /id="b0-number">([^<]+)</.exec(seen)?.[1]
      expect(old).toBeTruthy()
      // Finance replaces the account while the buyer is in their bank's app.
      // What buyers see changes only through the Owner (0141's guard): this test plays the approval.
      await tx.execute(sql`select set_config('vento.bank_show_request', (select id::text
        from collection_accounts where organization_id = ${w.org.id} and account_number = ${old}), true)`)
      await tx.execute(sql`update collection_accounts set account_number = '5550001112'
        where organization_id = ${w.org.id} and account_number = ${old}`)
      await send(w, token)
      const r = await tx.execute<{ shown: string }>(sql`select pa.accounts::text as shown
        from transfer_notices n join payment_page_accounts pa on pa.id = n.shown_accounts_id
        where n.organization_id = ${w.org.id}`)
      expect(r.rows[0]?.shown).toContain(old)
    }))

  it('decision 1: a card payment for the same amount leaves the notice waiting', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      await send(w, token)
      const res = await w.post(token, '2479167')
      expect(res.status).toBe(303)
      const reference = w.referenceOf(res)
      w.pay(reference)
      await w.app.request(`/pay/${token}/done?reference=${reference}`)
      await w.settled()
      expect(await receiptsOf(tx, w.org.id, w.adaezeSale)).toHaveLength(1)
      expect(await statuses(tx, w.org.id)).toEqual(['waiting'])
    }))

  it('decision 6: dates on the page carry the year', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      const sentOn = addDays(lagosTodayIso(), -2)
      await send(w, token, { sentOn })
      const line = /You told us about [^<]+/.exec(await get(w, `/pay/${token}`))?.[0]
      expect(line).toContain(sentOn.slice(0, 4))
    }))

  it('says a hidden character in the bank reference is the problem, not its length', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      const res = await send(w, token, { bankReference: 'FT\t123' })
      expect(res.status).toBe(422)
      const html = await res.text()
      expect(html).not.toContain(T.referenceTooLong)
    }))

  it('refuses an oversized body and escapes what was typed', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      expect((await send(w, token, { bankReference: 'x'.repeat(5000) })).status).toBe(413)
      const res = await send(w, token, { amount: '"><script>x()</script>' })
      expect(res.status).toBe(422)
      expect(await res.text()).not.toContain('<script>x()')
      expect(await statuses(tx, w.org.id)).toEqual([])
    }))
})
