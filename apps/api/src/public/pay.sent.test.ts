import { addDays, lagosTodayIso, TRANSFER_NOTICE_WORDS as T } from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { env } from '@/env'
import { createRateLimiter } from '@/lib/rate-limit'
import { type PayWorld, payWorld } from '@/modules/finance/paystack/money/pay.test-world'
import { withRollback } from '@/test/db'
import { setOverride } from '@/test/factories'

// Three ways to get paid B3a (plan §3 rules 5–6, §4): "I've sent it" on the payment page. A plain
// form under the bank details; a notice per amount and day, at most 5 waiting; the thank-you
// never says paid; the application form's guards. Dates are relative to the Lagos today the route
// reads, so the tests pass whatever day they run. No test reaches Paystack.

const T120 = { timeout: 120_000 }
const NEVER_SHOWN = ['Adaeze', 'Okonkwo', 'adaeze.', 'VENTO/', 'CUS_', '+234']

/** As the page escapes it. */
const esc = (s: string) => s.replaceAll("'", '&#39;')

type Form = { amount?: string; sentOn?: string; bankReference?: string }

const page = (tx: DbOrTx, o: Parameters<typeof payWorld>[1] = {}) =>
  payWorld(tx, { page: true, ...o })

function send(w: PayWorld, token: string, f: Form = {}, origin: string | null = env.WEB_ORIGIN) {
  const body = new URLSearchParams({
    amount: f.amount ?? '2,479,167.00',
    sentOn: f.sentOn ?? lagosTodayIso(),
    bankReference: f.bankReference ?? '',
  })
  return w.app.request(`/pay/${token}/sent`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      ...(origin && { origin }),
    },
    body: body.toString(),
  })
}

const notices = async (w: PayWorld) =>
  (
    await w.db.execute<{ amount: string; sent_on: string; status: string; bank_reference: string }>(
      sql`select amount::text as amount, sent_on::text as sent_on, status::text as status,
        bank_reference from transfer_notices where organization_id = ${w.org.id}
        order by created_at, id`,
    )
  ).rows

async function replica(tx: DbOrTx, q: SQL) {
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(q)
  await tx.execute(sql`set local session_replication_role = origin`)
}

describe("I've sent it", T120, () => {
  it('draws the form under the bank details, pre-filled, with no script needed', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      const html = await (await w.app.request(`/pay/${token}`)).text()
      const form = html.slice(html.indexOf('<details id="sent">'))
      expect(form).toContain(`action="/pay/${token}/sent"`)
      expect(form).toContain('id="sent-amount" name="amount"')
      expect(form).toContain('value="25,500,000.00"')
      const today = lagosTodayIso()
      expect(form).toContain(`min="${addDays(today, -30)}" max="${today}" value="${today}"`)
      expect(form).toContain('maxlength="60"')
      // The set of bank details drawn rides along, so the notice names what the buyer saw.
      expect(form).toMatch(/<input type="hidden" name="shown" value="[0-9a-f-]{36}">/)
      expect(form).toContain(`<summary>${esc(T.sentSummary)}</summary>`)
      expect(html.indexOf('<details id="sent">')).toBeGreaterThan(html.indexOf('id="amount-due"'))
    }))

  it('records a notice, thanks the buyer without saying paid, and emails Finance once a day', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      w.mailer.clear()
      const res = await send(w, token, { bankReference: 'FT26365ABC' })
      expect(res.status).toBe(303)
      expect(res.headers.get('location')).toBe(`/pay/${token}?sent=1#sent-status`)
      await w.settled()
      expect(await notices(w)).toEqual([
        {
          amount: '2479167.00',
          sent_on: lagosTodayIso(),
          status: 'waiting',
          bank_reference: 'FT26365ABC',
        },
      ])
      const toFinance = w.mailer.messages.filter((m) => m.tag === 'finance_alert')
      expect(toFinance.length).toBeGreaterThan(0)
      const html = await (await w.app.request(`/pay/${token}?sent=1`)).text()
      expect(html).toContain(esc(T.thanks('Victoria Gardens Dev. Ltd')))
      expect(html).toContain(T.told('₦2,479,167.00', lagosTodayIso()))
      // The redirect's fragment lands on one focusable box: thanks, then the list.
      expect(html).toContain(
        '<div class="notice told" id="sent-status" role="status" tabindex="-1">',
      )
      expect(html).toContain(`<summary>${T.sentAnother}</summary>`)
      expect(html.toLowerCase()).not.toMatch(/\bpaid\b/)
      for (const word of NEVER_SHOWN) expect(html).not.toContain(word)
      expect(html).not.toContain('FT26365ABC')
      // A second amount the same day: a second notice, no second email.
      w.mailer.clear()
      expect((await send(w, token, { amount: '500000' })).status).toBe(303)
      await w.settled()
      expect(await notices(w)).toHaveLength(2)
      expect(w.mailer.messages.filter((m) => m.tag === 'finance_alert')).toEqual([])
    }))

  it('returns the waiting notice for the same press twice', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      expect((await send(w, token)).status).toBe(303)
      expect((await send(w, token, { amount: '2479167' })).status).toBe(303)
      expect(await notices(w)).toHaveLength(1)
    }))

  it('refuses a sixth waiting notice on the sale', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      for (const amount of ['1000', '2000', '3000', '4000', '5000']) {
        expect((await send(w, token, { amount })).status).toBe(303)
      }
      const res = await send(w, token, { amount: '6000' })
      expect(res.status).toBe(422)
      const html = await res.text()
      expect(html).toContain(esc(T.tooManyWaiting('Victoria Gardens Dev. Ltd')))
      // Focused, in an open fold, so a phone scrolls to it.
      expect(html).toContain(
        '<p class="error" id="sent-full" role="alert" tabindex="-1" autofocus>',
      )
      expect(html).toContain('<details id="sent" open>')
      expect(await notices(w)).toHaveLength(5)
    }))

  it('keeps the date between 30 days back and today, Lagos, and checks the amount', () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      const today = lagosTodayIso()
      const refused = async (f: Form, words: string) => {
        const res = await send(w, token, f)
        expect(res.status).toBe(422)
        const html = await res.text()
        expect(html).toContain(esc(words))
        expect(html).toContain('<details id="sent" open>')
      }
      await refused({ sentOn: addDays(today, 1) }, T.dateFuture)
      await refused({ sentOn: addDays(today, -31) }, T.dateTooOld)
      await refused({ sentOn: 'yesterday' }, T.dateUnreadable)
      await refused({ amount: '0' }, T.amountZero)
      await refused({ amount: 'lots' }, T.amountUnreadable('NGN'))
      await refused({ amount: '1,5' }, T.amountUnreadable('NGN'))
      await refused({ amount: '£100' }, T.otherCurrency('NGN'))
      await refused({ bankReference: 'FT\t1' }, T.referenceHidden)
      await refused({ bankReference: '<b>FT1</b>' }, T.referenceCharacters)
      await refused({ amount: '90,000,000.00' }, "That's more than the ₦85,000,000.00 left")
      await refused({ bankReference: 'X'.repeat(41) }, T.referenceTooLong)
      expect(await notices(w)).toHaveLength(0)
      expect((await send(w, token, { sentOn: addDays(today, -30) })).status).toBe(303)
      expect((await send(w, token, { sentOn: today, amount: '1' })).status).toBe(303)
      expect(await notices(w)).toHaveLength(2)
    }))

  it("refuses another site's post and a closed sale, and is off without the payment page", () =>
    withRollback(async (tx) => {
      const w = await page(tx)
      const token = await w.tokenOf()
      expect((await send(w, token, {}, 'https://evil.example')).status).toBe(403)
      await replica(
        tx,
        sql`update subscriptions set status = 'cancelled' where id = ${w.adaezeSale}`,
      )
      expect((await send(w, token)).status).toBe(404)
      await replica(tx, sql`update subscriptions set status = 'offered' where id = ${w.adaezeSale}`)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.payment_page', enabled: false })
      expect((await send(w, token)).status).toBe(404)
      expect(await notices(w)).toHaveLength(0)
      // GET on the path goes back to the page (a refresh, a bookmark), never a page of its own.
      const back = await w.app.request(`/pay/${token}/sent`)
      expect(back.status).toBe(303)
      expect(back.headers.get('location')).toBe(`/pay/${token}`)
    }))

  it('takes 10 presses an hour per link, then 429, apart from Pay', () =>
    withRollback(async (tx) => {
      const limiter = createRateLimiter(true)
      const w = await page(tx, { limiter })
      const token = await w.tokenOf()
      for (let i = 0; i < 10; i += 1)
        expect((await send(w, token, { amount: '0' })).status).toBe(422)
      const limited = await send(w, token)
      expect(limited.status).toBe(429)
      expect(limited.headers.get('retry-after')).toBe('3600')
      const html = await limited.text()
      expect(html).toContain(esc(T.tooManyPresses))
      // Try again goes to the page by GET, never to /sent (which has no page).
      const again = /<a[^>]*href="([^"]+)"/.exec(html)?.[1]
      expect(again).toBe(`/pay/${token}`)
      expect((await w.app.request(again ?? '')).status).toBe(200)
      expect((await w.post(token, '1')).status).toBe(422)
    }))
})
