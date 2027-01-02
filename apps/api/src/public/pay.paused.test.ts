import { PAY_PAGE_WORDS as W } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { startCheckout } from '@/modules/finance/paystack/money/checkout'
import {
  type PayWorld,
  payWorld,
  receiptsOf,
} from '@/modules/finance/paystack/money/pay.test-world'
import { linkFactsByToken } from '@/modules/finance/paystack/money/pay-links'
import { setCompany, setSwitch } from '@/platform/operations/paystack-switches'
import type { PlatformActor } from '@/platform/platform-audit'
import { withRollback } from '@/test/db'
import { createSuperAdmin } from '@/test/factories'

// The payment page while Vento Real Estate's console has Paystack off (three ways to get paid,
// plan §9a; B6): the bank account only, no card; a Pay pressed on a page drawn before the pause
// is refused in plain words and nothing reaches Paystack; a card payment started before the
// pause still settles into a receipt. No test reaches Paystack.

const T = { timeout: 120_000 }
const esc = (s: string) => s.replaceAll("'", '&#39;')

async function actor(tx: DbOrTx): Promise<PlatformActor> {
  const admin = await createSuperAdmin(tx)
  return { userId: admin.id, name: admin.name, channel: 'console', operator: 'test' }
}

const allOff = async (tx: DbOrTx) =>
  setSwitch(tx, await actor(tx), {
    scope: 'all',
    isOn: false,
    reason: 'Paystack incident',
    customerMessage: 'Card payments are off for now.',
  })

const stop = async (tx: DbOrTx, w: PayWorld) =>
  setCompany(
    tx,
    await actor(tx),
    {
      organizationId: w.org.id,
      entityId: w.victoria.id,
      customerMessage: 'Card payments are off for now.',
      reason: 'Under review',
    },
    true,
  )

const checkouts = async (tx: DbOrTx, w: PayWorld) =>
  (
    await tx.execute<{ n: number }>(sql`select count(*)::int as n from paystack_checkouts
      where organization_id = ${w.org.id}`)
  ).rows[0]?.n ?? 0

describe('the payment page while Paystack is paused', T, () => {
  it.each([
    ['for everyone', (tx: DbOrTx) => allOff(tx)],
    ['for the company', (tx: DbOrTx, w: PayWorld) => stop(tx, w)],
  ] as const)('shows the bank account and no card when paused %s', (_, pause) =>
    withRollback(async (tx) => {
      const w = await payWorld(tx, { page: true })
      const token = await w.tokenOf()
      expect(await (await w.app.request(`/pay/${token}`)).text()).toContain(W.byCard)
      await pause(tx, w)
      const res = await w.app.request(`/pay/${token}`)
      expect(res.status).toBe(200)
      const html = await res.text()
      expect(html).not.toContain(W.byCard)
      expect(html).not.toContain(W.otherWays)
      expect(html).toContain('0123456789')
      // The buyer's own account isn't mentioned either while paused.
      expect(html).not.toContain(esc(W.ownAccountToo))
    }),
  )

  it('refuses a Pay pressed on a page drawn before the pause, in plain words, with no checkout', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx, { page: true })
      const token = await w.tokenOf()
      await w.app.request(`/pay/${token}`)
      await stop(tx, w)
      const res = await w.post(token, '100000')
      expect(res.status).toBe(422)
      const html = await res.text()
      expect(html).toContain(esc(W.cardPausedTitle))
      expect(html).toContain(W.cardPaused)
      expect(html).not.toContain(W.tryCardAgain)
      expect(html).toContain('0123456789')
      expect(await checkouts(tx, w)).toBe(0)
    }))

  it('refuses at the start itself when the pause lands after the page was checked', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx, { page: true })
      const token = await w.tokenOf()
      const facts = await linkFactsByToken(tx, token)
      if (!facts?.linkId || !facts.email) throw new Error('no link')
      await allOff(tx)
      const started = await startCheckout(
        w.checkoutDeps(),
        { ...facts, linkId: facts.linkId, email: facts.email },
        token,
        '100000.00',
      )
      expect(started).toEqual({ kind: 'paused' })
      expect(await checkouts(tx, w)).toBe(0)
      expect(w.fake.checkouts.size).toBe(0)
    }))

  it('with the payment page off, the card page is the neutral 404 while paused', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const token = await w.tokenOf()
      expect((await w.app.request(`/pay/${token}`)).status).toBe(200)
      await allOff(tx)
      expect((await w.app.request(`/pay/${token}`)).status).toBe(404)
    }))

  it('still receipts a card payment started before the pause and finished after it', () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx, { page: true })
      const token = await w.tokenOf()
      const reference = w.referenceOf(await w.post(token, '250000'))
      expect(reference).toMatch(/^vnt-/)
      await stop(tx, w)
      w.pay(reference)
      const done = await w.app.request(`/pay/${token}/done?reference=${reference}`)
      expect(done.status).toBe(200)
      await w.settled()
      const receipts = await receiptsOf(tx, w.org.id, w.adaezeSale)
      expect(receipts.map((r) => [r.amount, r.method])).toEqual([['250000.00', 'card']])
    }))
})
