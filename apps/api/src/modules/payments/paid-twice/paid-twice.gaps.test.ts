import { addDays } from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { type DbOrTx, db } from '@/db/client'
import { paidAtOn } from '@/modules/finance/paystack/money/money.test-world'
import {
  type ResolveWorld,
  resolveWorld,
} from '@/modules/finance/paystack/money/resolve.test-world'
import { settleReference } from '@/modules/finance/paystack/money/settle'
import { expectedAllocation } from '@/modules/payments/receipts-read'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { clientAs } from '@/test/router-client'
import { noticeOn } from '../transfer-notices/notices.test-world'

// Three ways to get paid B3b, the edges beside paid-twice.test.ts: both orders at 7 and 8 days,
// the window by the day the money arrived (a Paystack receipt's paid-at day in Lagos, not the day
// it was matched), reversals, the buyer's other sale, the notice case, and two people checking at
// once. Dates are relative to today.

const T = { timeout: 120_000 }
const AMOUNT = '2479167.00'

const countOf = async (tx: DbOrTx, organizationId: string) =>
  (
    await tx.execute<{ n: number }>(sql`select count(*)::int as n from paid_twice_checks
      where organization_id = ${organizationId}`)
  ).rows[0]?.n

async function replica(tx: DbOrTx, q: SQL) {
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(q)
  await tx.execute(sql`set local session_replication_role = origin`)
}

/** The sale began a month ago, so money paid days ago is receipted on the day it was paid. */
const soldAMonthAgo = (tx: DbOrTx, saleId: string) =>
  replica(
    tx,
    sql`update subscriptions set subscribed_on = ${addDays(TODAY, -30)}::date where id = ${saleId}`,
  )

async function bank(w: ResolveWorld, sale = w.adaezeSale) {
  return (await w.record(w.tunde.user, sale, AMOUNT, { email: false })).receipt.id
}

describe('the 7-day window, both orders', T, () => {
  it.each([
    [7, 1],
    [8, 0],
  ])('Paystack paid first, the bank money %i days later: %i check', (days, n) =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      await soldAMonthAgo(tx, w.adaezeSale)
      await w.receipted(AMOUNT, { paidAt: paidAtOn(addDays(TODAY, -days)) })
      await bank(w)
      expect(await countOf(tx, w.org.id)).toBe(n)
    }),
  )

  it('the paid day is the Lagos day: 23:30 UTC eight days ago is seven days ago', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      await soldAMonthAgo(tx, w.adaezeSale)
      await bank(w)
      await w.receipted(AMOUNT, { paidAt: `${addDays(TODAY, -8)}T23:30:00.000Z` })
      expect(await countOf(tx, w.org.id)).toBe(1)
    }))
})

describe(
  'decision 1: the window uses the day the money arrived, not the day it was matched',
  T,
  () => {
    // Last month's books are closed, so money paid in it and matched now is dated the first of
    // this month (the first open day): the receipt's day is not when the money arrived.
    const monthStart = `${TODAY.slice(0, 7)}-01`
    const lastMonthEnd = addDays(monthStart, -1)
    const paidOn = addDays(lastMonthEnd, -20)
    const closedBooks = async (tx: DbOrTx) => {
      const w = await resolveWorld(tx, {
        startOn: addDays(lastMonthEnd, -80),
        lockedThrough: lastMonthEnd,
      })
      await replica(
        tx,
        sql`update subscriptions set subscribed_on = ${addDays(lastMonthEnd, -60)}::date
        where id = ${w.adaezeSale}`,
      )
      return w
    }
    const matchPaidOn = async (w: ResolveWorld, day: string) => {
      const q = await w.queueUnknown(AMOUNT, { paidAt: paidAtOn(day) })
      await w.match(w.tunde.user, q.id, w.adaezeSale)
    }
    const bankArrivedOn = async (tx: DbOrTx, w: ResolveWorld, day: string) => {
      const id = await bank(w)
      await replica(tx, sql`update receipts set received_on = ${day}::date where id = ${id}`)
    }

    it('decision 1: paid and banked the same day, matched after the books closed: one check', () =>
      withRollback(async (tx) => {
        const w = await closedBooks(tx)
        await bankArrivedOn(tx, w, paidOn)
        await matchPaidOn(w, paidOn)
        expect(await countOf(tx, w.org.id)).toBe(1)
      }))

    it('decision 1: bank money arriving on the match day, three weeks after Paystack was paid: no check', () =>
      withRollback(async (tx) => {
        const w = await closedBooks(tx)
        await bankArrivedOn(tx, w, monthStart)
        await matchPaidOn(w, paidOn)
        expect(await countOf(tx, w.org.id)).toBe(0)
      }))

    it('decision 1: matched first, then the bank receipt for the day Paystack was paid: one check', () =>
      withRollback(async (tx) => {
        const w = await resolveWorld(tx)
        // The sale is dated today, so the match is too, though Paystack was paid ten days ago.
        const q = await w.queueUnknown(AMOUNT, { paidAt: paidAtOn(addDays(TODAY, -10)) })
        await w.match(w.tunde.user, q.id, w.adaezeSale)
        await soldAMonthAgo(tx, w.adaezeSale)
        await w.record(w.tunde.user, w.adaezeSale, AMOUNT, {
          email: false,
          receivedOn: addDays(TODAY, -10),
        })
        expect(await countOf(tx, w.org.id)).toBe(1)
      }))
  },
)

describe('what never pairs', T, () => {
  it('a reversed Paystack receipt, when the bank receipt comes after', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const paid = await w.receipted(AMOUNT)
      await w.reverse(paid.receiptIds[0] ?? '', { reason: 'recorded_twice' })
      await bank(w)
      expect(await countOf(tx, w.org.id)).toBe(0)
    }))

  it("the same buyer's other sale", () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const other = await w.sell('C-01', w.adaeze.id)
      await bank(w, other)
      const q = await w.queueUnknown(AMOUNT)
      await w.match(w.tunde.user, q.id, w.adaezeSale)
      expect(await countOf(tx, w.org.id)).toBe(0)
    }))

  it('a notice marked not in the bank, when Paystack money lands', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const notice = await noticeOn(tx, w.org.id, w.adaezeSale, AMOUNT)
      await w
        .client(w.tunde.user)
        .client.payments.closeTransferNotice({ id: notice, reason: 'not_in_account' })
      await w.receipted(AMOUNT)
      expect(await countOf(tx, w.org.id)).toBe(0)
    }))
})

describe('another organization', T, () => {
  it("its receipt of the same amount doesn't pair", () =>
    withRollback(async (tx) => {
      const theirs = await resolveWorld(tx)
      await bank(theirs)
      const mine = await resolveWorld(tx)
      await mine.receipted(AMOUNT)
      expect(await countOf(tx, mine.org.id)).toBe(0)
      expect(await countOf(tx, theirs.org.id)).toBe(0)
    }))
})

describe('two people checking at once', T, () => {
  it('one answer is kept and the other is already_checked, whoever wins', async () => {
    const w = await db.transaction((tx) => resolveWorld(tx))
    const as = (user: typeof w.tunde.user) =>
      clientAs(db, user, { activeOrganizationId: w.org.id, storage: w.storage }).client
    const t = w.transfer(AMOUNT)
    await settleReference(w.deps(w.answer(t), { db }), { ...w.lineage, reference: t.reference })
    await as(w.tunde.user).finance.receipts.record({
      subscriptionId: w.adaezeSale,
      amount: AMOUNT,
      currency: 'NGN',
      receivedOn: TODAY,
      method: 'bank_transfer',
      collectionAccountId: w.wema,
      bankReference: null,
      note: null,
      fx: null,
      expectedAllocation: await expectedAllocation(db, w.org.id, w.adaezeSale, AMOUNT, TODAY),
      duplicateOf: null,
      emailReceipt: false,
    })
    const [row] = (await as(w.tunde.user).payments.paidTwiceChecks({})).items
    if (!row) throw new Error('no check')
    const out = await Promise.allSettled([
      as(w.tunde.user).payments.checkPaidTwice({ id: row.id, outcome: 'two_payments' }),
      as(w.aisha.user).payments.checkPaidTwice({ id: row.id, outcome: 'same_money' }),
    ])
    const won = out.filter((o) => o.status === 'fulfilled')
    const lost = out.filter((o) => o.status === 'rejected')
    expect([won.length, lost.length]).toEqual([1, 1])
    expect(lost[0]).toMatchObject({ reason: { data: { reason: 'already_checked' } } })
    const [kept] = (await as(w.tunde.user).payments.paidTwiceChecks({ status: 'checked' })).items
    expect(kept).toEqual(won[0]?.status === 'fulfilled' ? won[0].value : null)
  })
})
