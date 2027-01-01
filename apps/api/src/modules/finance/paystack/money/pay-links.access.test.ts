import { randomUUID } from 'node:crypto'
import { addDays, PAY_LINK_WHY } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { type DbOrTx, db } from '@/db/client'
import { env } from '@/env'
import { subscriptionMoney } from '@/modules/payments/money-read'
import { at, inLagosMorning, onDay, shift } from '@/modules/payments/reminders/reminders.test-world'
import { runReminders } from '@/modules/payments/reminders/run'
import { loadStatementForSystem } from '@/modules/payments/statement/statement-snapshot'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createMember, setOverride } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { DEPOSIT } from '../../../payments/receipts.test-world'
import { type MoneyWorld, moneyWorld } from './money.test-world'
import { cardOnly } from './pay.test-world'
import { payLinkOf, payLinksFor } from './pay-links'

// Finance slice 12 PR 2 (plan §6, §9 "Printable"; decision 0090): `paystack.payLink` out of
// scope and on closed sales; a statement or reminder carries the link only while the sale can take
// money, and never in foreign currency; two callers at once make one link.

const T = { timeout: 120_000 }

// Slice 12's card-only links: the payment page (B2) off. With it on: the B2 describe in
// pay-links.access.test.ts, and src/public/pay.page.test.ts for the page itself.
const world = async (tx: DbOrTx) => {
  const w = await moneyWorld(tx)
  await cardOnly(tx, w)
  return { ...w, tx }
}
type World = MoneyWorld & { tx: DbOrTx }

const linkCount = async (tx: DbOrTx, organizationId: string) =>
  (
    await tx.execute<{ n: number }>(sql`select count(*)::int as n from payment_links
      where organization_id = ${organizationId}`)
  ).rows[0]?.n

async function replica(tx: DbOrTx, q: ReturnType<typeof sql>) {
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(q)
  await tx.execute(sql`set local session_replication_role = origin`)
}

const setStatus = (w: World, set: ReturnType<typeof sql>) =>
  replica(w.tx, sql`update subscriptions set ${set} where id = ${w.adaezeSale}`)

/** Makes the sale active with its first instalment due `days` ago. */
async function overdue(w: World, saleId: string, days = 10, gbp = false) {
  const currency = gbp ? 'GBP' : 'NGN'
  const money = await subscriptionMoney(w.tx, w.org.id, [{ id: saleId, currency }], TODAY)
  const deposit = money.get(saleId)?.depositAmount ?? DEPOSIT
  await w.record(w.tunde.user, saleId, deposit, {
    email: false,
    ...(gbp && {
      currency: 'GBP' as const,
      fx: { rate: '2000.00', source: 'cbn_official' as const, date: TODAY },
      method: 'foreign_transfer' as const,
      account: w.vgGbp,
    }),
  })
  const first = await w.tx.execute<{ due: string }>(sql`select min(due_on)::text as due
    from schedule_rows where subscription_id = ${saleId} and kind = 'instalment'`)
  const target = addDays(TODAY, -days)
  const by = (Date.parse(target) - Date.parse(first.rows[0]?.due ?? target)) / 86_400_000
  await shift(w.tx, saleId, Math.round(by))
}

/** Send reminder by hand: what the buyer is sent. */
const sendReminder = (w: World, saleId: string) =>
  inLagosMorning(async () => {
    const { client } = clientAs(w.tx, w.grace.user)
    const preview = await client.sales.reminders.preview({ subscriptionIds: [saleId] })
    await client.sales.reminders.send({ subscriptionIds: [saleId], requestKey: randomUUID() })
    const item = preview.items[0]
    expect(item?.skip).toBeNull()
    return item?.lines.join('\n') ?? ''
  })

describe('paystack.payLink out of scope', T, () => {
  it('is NOT_FOUND for another organization’s sale and for one outside the member’s limits', () =>
    withRollback(async (tx) => {
      const a = await world(tx)
      const b = await world(tx)
      const theirs = clientAs(tx, b.tunde.user).client
      await expect(theirs.paystack.payLink({ subscriptionId: a.adaezeSale })).rejects.toMatchObject(
        { code: 'NOT_FOUND' },
      )
      const limited = await createMember(tx, a.org, {
        role: 'sales',
        entityIds: [a.parkview.id],
      })
      await expect(
        clientAs(tx, limited.user).client.paystack.payLink({ subscriptionId: a.adaezeSale }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect(await linkCount(tx, a.org.id)).toBe(0)
      expect((await payLinksFor(tx, b.org.id, [a.adaezeSale])).size).toBe(0)
    }))
})

describe('a closed sale', T, () => {
  it.each([
    ['completed', sql`status = 'completed', activated_at = now(), completed_at = now()`],
    ['lapsed', sql`status = 'lapsed', lapsed_at = now()`],
    ['cancelled', sql`status = 'cancelled'`],
  ])('%s: no address, even where a link was made before; no new one on statements', (_, set) =>
    withRollback(async (tx) => {
      const w = await world(tx)
      expect(await payLinkOf(tx, w.org.id, w.adaezeSale)).toBeDefined()
      await setStatus(w, set)
      const out = await clientAs(tx, w.tunde.user).client.paystack.payLink({
        subscriptionId: w.adaezeSale,
      })
      expect(out.url).toBeNull()
      const st = await loadStatementForSystem(tx, w.org, w.adaezeSale, TODAY)
      expect(st.snapshot.paymentInstructions.payUrl).toBeUndefined()
    }),
  )

  it('test mode where live keys are on: payLink says so', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      env.PAYSTACK_LIVE_KEYS = 'on'
      try {
        const out = await clientAs(tx, w.tunde.user).client.paystack.payLink({
          subscriptionId: w.adaezeSale,
        })
        expect(out).toEqual({
          url: null,
          why: PAY_LINK_WHY.testMode('Victoria Gardens Dev. Ltd'),
        })
      } finally {
        env.PAYSTACK_LIVE_KEYS = 'off'
      }
    }))
})

describe('the link on reminders and statements', T, () => {
  it('a reminder sent by hand for a naira sale carries the sale’s link', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await overdue(w, w.adaezeSale)
      const lines = await sendReminder(w, w.adaezeSale)
      expect(lines).toContain(`Or pay by card: ${await payLinkOf(tx, w.org.id, w.adaezeSale)}`)
    }))

  it('none with finance.paystack off', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await overdue(w, w.adaezeSale)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.paystack', enabled: false })
      expect(await sendReminder(w, w.adaezeSale)).not.toContain('/pay/')
      expect(await linkCount(tx, w.org.id)).toBe(0)
    }))

  it('none on a foreign-currency sale’s reminder or statement, and no link row', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const gbp = await w.offer('A-03', w.chidi.id, { fx: { rate: '2000.00' } })
      await overdue(w, gbp, 10, true)
      expect(await sendReminder(w, gbp)).not.toContain('/pay/')
      const st = await loadStatementForSystem(tx, w.org, gbp, TODAY)
      expect(st.snapshot.paymentInstructions.payUrl).toBeUndefined()
      expect(await linkCount(tx, w.org.id)).toBe(0)
    }))

  it('the daily run emails the link with a Pay now button; the audit never holds it', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await overdue(w, w.adaezeSale, 0)
      await clientAs(tx, w.aisha.user).client.finance.settings.setReminders({ on: true })
      await onDay(tx, TODAY, () =>
        runReminders(tx, w.mailer, () => at(TODAY), { organizationId: w.org.id }),
      )
      const url = (await payLinkOf(tx, w.org.id, w.adaezeSale)) ?? ''
      const [sent] = w.mailer.to('adaeze.okonkwo@example.com')
      expect(sent?.text).toContain(`Or pay by card: ${url}`)
      expect(sent?.html).toContain(`href="${url}"`)
      const audit = await tx.execute(sql`select metadata, target_label from audit_events
        where organization_id = ${w.org.id}`)
      expect(JSON.stringify(audit.rows)).not.toContain(url.split('/pay/')[1])
    }))
})

describe('the link with the payment page on (B2)', T, () => {
  // The organization's default (internal): `finance.payment_page` on.
  const pageWorld = async (tx: DbOrTx) => ({ ...(await moneyWorld(tx)), tx })

  it('a reminder without Paystack carries the link as "Or pay online"', () =>
    withRollback(async (tx) => {
      const w = await pageWorld(tx)
      await overdue(w, w.adaezeSale)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.paystack', enabled: false })
      const lines = await sendReminder(w, w.adaezeSale)
      const url = await payLinkOf(tx, w.org.id, w.adaezeSale)
      expect(url).toBeDefined()
      expect(lines).toContain(`Or pay online: ${url}`)
      expect(lines).not.toContain('Or pay by card')
    }))

  it('a foreign-currency sale’s reminder and statement carry it too', () =>
    withRollback(async (tx) => {
      const w = await pageWorld(tx)
      const gbp = await w.offer('A-03', w.chidi.id, { fx: { rate: '2000.00' } })
      await overdue(w, gbp, 10, true)
      const url = await payLinkOf(tx, w.org.id, gbp)
      expect(await sendReminder(w, gbp)).toContain(`Or pay online: ${url}`)
      const st = await loadStatementForSystem(tx, w.org, gbp, TODAY)
      expect(st.snapshot.paymentInstructions).toMatchObject({ payUrl: url, payPage: true })
    }))

  it('paystack.payLink gives the link where a card can’t be taken; a closed sale still none', () =>
    withRollback(async (tx) => {
      const w = await pageWorld(tx)
      const c = clientAs(tx, w.tunde.user).client
      await replica(tx, sql`update contacts set email = null where id = ${w.adaeze.id}`)
      const out = await c.paystack.payLink({ subscriptionId: w.adaezeSale })
      expect(out.url).toBe(await payLinkOf(tx, w.org.id, w.adaezeSale))
      await setStatus(w, sql`status = 'cancelled'`)
      expect((await c.paystack.payLink({ subscriptionId: w.adaezeSale })).url).toBeNull()
    }))
})

describe('two callers at once', T, () => {
  it('make one link and get the same address', async () => {
    const w = await db.transaction((tx) => moneyWorld(tx))
    const urls = await Promise.all(
      Array.from({ length: 5 }, () => payLinkOf(db, w.org.id, w.adaezeSale)),
    )
    expect(urls[0]).toBeDefined()
    expect(new Set(urls).size).toBe(1)
    expect(await linkCount(db, w.org.id)).toBe(1)
  })
})
