import { addDays, foreignAmount } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import {
  approvalRequests,
  collectionAccounts,
  ledgerAccounts,
  postingLinks,
  receiptReversals,
  receipts,
  refundPayments,
  refunds,
  units,
} from '@/db/schema'
import { TODAY } from '@/modules/sales/sales.test-world'
import { saleInput } from '@/modules/sales/subscriptions.test-world'
import { withRollback } from '@/test/db'
import { createPriceList, startBooks } from '@/test/factories'
import { setLockForTest } from '@/test/lock-books'
import { DEPOSIT } from '../payments/receipts.test-world'
import {
  ledgerOf,
  ledgerRowCount,
  monthEndOf,
  type PostingWorld,
  postingWorld,
  START,
  saleBalance,
} from './posting.test-world'
import { post } from './seam'

/**
 * A GBP sale in Parkview Residences (books started) with a ₦ legal fee due with the deposit, and
 * a GBP collection account for Parkview.
 */
async function gbpFeeSale(w: PostingWorld, rate: string, fee: string) {
  await startBooks(w.tx, w.org, w.parkview.id, { startOn: START })
  const [u] = await w.tx
    .select({ id: units.id, typeId: units.unitTypeId })
    .from(units)
    .where(and(eq(units.organizationId, w.org.id), eq(units.projectId, w.pv.id)))
    .limit(1)
  if (!u) throw new Error('no unit')
  const [acct] = await w.tx
    .insert(collectionAccounts)
    .values({
      organizationId: w.org.id,
      entityId: w.parkview.id,
      bankName: 'Access Bank GBP',
      accountName: 'Collections',
      accountNumber: 'GB29NWBK60161331926800',
      currency: 'GBP',
      createdByUserId: w.org.owner.id,
    })
    .returning({ id: collectionAccounts.id })
  if (!acct) throw new Error('no account')
  const list = await createPriceList(w.tx, w.org, w.pv, {
    status: 'approved',
    effectiveFrom: TODAY,
    prices: [{ typeId: u.typeId, price: '85000000.00' }],
    charges: [{ name: 'Legal fee', basis: 'fixed', amount: fee, due: 'with_deposit' }],
  })
  const out = await w.client(w.grace.user).client.sales.subscriptions.create(
    saleInput({
      unitId: u.id,
      contactId: w.chidi.id,
      priceListId: list.id,
      listPrice: '85000000.00',
      plan: w.plan24,
      emailLetter: false,
      currency: 'GBP',
      fx: { rate, source: 'cbn_official', date: TODAY },
      charges: [{ label: 'Legal fee', amount: foreignAmount(fee, rate), due: 'with_deposit' }],
    }),
  )
  if (out.status !== 'created') throw new Error('expected created')
  return { sub: out.subscription.id, account: acct.id }
}

/** The code of the ledger account a bank account posts to. */
async function bankCode(w: PostingWorld, collectionAccountId: string) {
  const [a] = await w.tx
    .select({ code: ledgerAccounts.code })
    .from(ledgerAccounts)
    .where(eq(ledgerAccounts.collectionAccountId, collectionAccountId))
  return a?.code ?? 'none'
}

async function reverse(w: PostingWorld, receiptId: string) {
  const out = await w.client(w.tunde.user).client.finance.receipts.reverse({
    id: receiptId,
    reason: 'wrong_subscription',
    note: 'Wrong buyer',
  })
  if (out.status !== 'pending') throw new Error('expected pending')
  await w.client(w.aisha.user).client.approvals.decide({
    requestId: out.requestId,
    decision: 'approve',
  })
  return out.requestId
}

/** The company's net naira on an account code, over every entry. */
async function net(w: PostingWorld, code: string, entityId: string) {
  const r = await w.tx.execute<{ n: string }>(sql`
    select coalesce(sum(l.debit - l.credit), 0)::text as n from journal_lines l
    join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
    where l.organization_id = ${w.org.id} and l.entity_id = ${entityId} and a.code = ${code}`)
  return r.rows[0]?.n ?? 'none'
}

describe('kobo rounding through the database', () => {
  it('a foreign receipt whose parts round a kobo above the bank line get a debit to 7900', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const { sub, account } = await gbpFeeSale(w, '1957.123003', '4250000.00')
      const r = await w.record(w.tunde.user, sub, '16000.04', { ...w.gbp('1957.123003'), account })
      const [entry] = await ledgerOf(tx, w.org.id, w.parkview.id)
      expect(entry?.lines).toEqual([
        `Dr ${await bankCode(w, account)} 31314046.33 GBP 16000.04 @1957.123003`,
        'Cr 2200 27064055.88 GBP 13828.49 @1957.123003',
        'Cr 2210 4249990.46 GBP 2171.55 @1957.123003',
        'Dr 7900 0.01',
      ])
      expect(r.receipt.amountNgn).toBe('31314046.33')
    }))

  it('a foreign receipt whose parts round a kobo below the bank line get a credit to 7900', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const { sub, account } = await gbpFeeSale(w, '1957.123025', '4250000.00')
      const r = await w.record(w.tunde.user, sub, '16000.05', { ...w.gbp('1957.123025'), account })
      const [entry] = await ledgerOf(tx, w.org.id, w.parkview.id)
      expect(entry?.lines).toEqual([
        `Dr ${await bankCode(w, account)} 31314066.26 GBP 16000.05 @1957.123025`,
        'Cr 2200 27064075.75 GBP 13828.50 @1957.123025',
        'Cr 2210 4249990.50 GBP 2171.55 @1957.123025',
        'Cr 7900 0.01',
      ])
      expect(r.receipt.amountNgn).toBe('31314066.26')
    }))

  it('reversing it mirrors the 7900 line too, so 7900, 2200 and 2210 end at zero', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      await w.reverseRule()
      const { sub, account } = await gbpFeeSale(w, '1957.123003', '4250000.00')
      const r = await w.record(w.tunde.user, sub, '16000.04', { ...w.gbp('1957.123003'), account })
      await reverse(w, r.receipt.id)
      const [, reversed] = await ledgerOf(tx, w.org.id, w.parkview.id)
      expect(reversed?.lines).toEqual([
        `Cr ${await bankCode(w, account)} 31314046.33 GBP 16000.04 @1957.123003`,
        'Dr 2200 27064055.88 GBP 13828.49 @1957.123003',
        'Dr 2210 4249990.46 GBP 2171.55 @1957.123003',
        'Cr 7900 0.01',
      ])
      for (const code of ['7900', '2200', '2210']) {
        expect(await net(w, code, w.parkview.id)).toBe('0.00')
      }
    }))
})

/** Debits minus credits over every line in the organization, per company. */
async function trialBalance(w: PostingWorld) {
  const r = await w.tx.execute<{ entity_id: string; n: string }>(sql`
    select entity_id, sum(debit - credit)::text as n from journal_lines
    where organization_id = ${w.org.id} group by entity_id`)
  return r.rows.map((x) => x.n)
}

describe('2200, 2210 and 2220 clear to zero after a whole sale life', () => {
  it('in naira: a deposit with the legal fee, a second receipt, the ending, the refund due and its payment', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const sub = await w.parkviewSaleWithFee()
      await w.record(w.tunde.user, sub, '29750000.00', { account: w.access })
      await w.record(w.tunde.user, sub, '2479167.00', { account: w.access, reference: 'TRF-2' })
      const { refundId, quote } = await w.endWithRefund(sub, 'cancelled')
      await w.pay(w.tunde.user, refundId, quote.due, { account: w.access })
      for (const code of ['2200', '2210', '2220']) {
        expect(await saleBalance(tx, w.org.id, sub, code)).toEqual({ ngn: '0.00', amount: '0.00' })
      }
      expect(await trialBalance(w)).toEqual(['0.00'])
    }))

  it('in pounds: receipts at three rates, one reversed, a part-paid then fully paid refund', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      await w.reverseRule()
      const { sub, account } = await gbpFeeSale(w, '1957.123003', '4250000.00')
      await w.record(w.tunde.user, sub, '16000.04', { ...w.gbp('1957.123003'), account })
      const stray = await w.record(w.tunde.user, sub, '777.77', {
        ...w.gbp('1941.500000'),
        account,
        reference: 'TRF-2',
      })
      await w.record(w.tunde.user, sub, '1200.10', {
        ...w.gbp('1950.250000'),
        account,
        reference: 'TRF-3',
      })
      await reverse(w, stray.receipt.id)
      const { refundId, quote } = await w.endWithRefund(sub, 'cancelled')
      const fx = { rate: '1970.123457', source: 'cbn_official' as const, date: TODAY }
      await w.pay(w.tunde.user, refundId, '1000.00', { account, fx })
      await w.pay(w.tunde.user, refundId, (Number(quote.due) - 1000).toFixed(2), { account, fx })
      expect((await ledgerOf(tx, w.org.id)).map((e) => e.key)).toEqual([
        'receipt:recorded',
        'receipt:recorded',
        'receipt:recorded',
        'receipt:reversed',
        'refund:due',
        'refund_payment:paid',
        'refund_payment:paid',
      ])
      for (const code of ['2200', '2210', '2220']) {
        expect(await saleBalance(tx, w.org.id, sub, code)).toEqual({ ngn: '0.00', amount: '0.00' })
      }
      expect(await trialBalance(w)).toEqual(['0.00'])
    }))
})

describe('a receipt allocated across a sale’s charges and principal', () => {
  const sale = async (w: PostingWorld) => w.parkviewSaleWithFee()

  it('a part-payment inside the deposit credits only 2200', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const sub = await sale(w)
      await w.record(w.tunde.user, sub, '1000000.00', { account: w.access })
      const [entry] = await ledgerOf(tx, w.org.id, w.parkview.id)
      expect(entry?.lines.slice(1)).toEqual(['Cr 2200 1000000.00'])
    }))

  it('the deposit and the fee in one go, then the first instalment on top, splits 2210 from 2200', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const sub = await sale(w)
      await w.record(w.tunde.user, sub, '31000000.00', { account: w.access })
      const [entry] = await ledgerOf(tx, w.org.id, w.parkview.id)
      expect(entry?.lines.slice(1)).toEqual(['Cr 2200 26750000.00', 'Cr 2210 4250000.00'])
    }))

  it('a receipt that only finishes the fee after the deposit is paid credits only 2210', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const sub = await sale(w)
      await w.record(w.tunde.user, sub, '25500000.00', { account: w.access })
      await w.record(w.tunde.user, sub, '4250000.00', { account: w.access, reference: 'TRF-2' })
      const entries = await ledgerOf(tx, w.org.id, w.parkview.id)
      expect(entries.map((e) => e.lines.slice(1))).toEqual([
        ['Cr 2200 25500000.00'],
        ['Cr 2210 4250000.00'],
      ])
    }))

  it('a receipt larger than everything owed holds the excess as buyer money held', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const sub = await sale(w)
      await w.record(w.tunde.user, sub, '90000000.00', { account: w.access })
      const [entry] = await ledgerOf(tx, w.org.id, w.parkview.id)
      expect(entry?.lines.slice(1)).toEqual(['Cr 2200 85750000.00', 'Cr 2210 4250000.00'])
    }))
})

describe('reversals: held, pending, refused and repeated', () => {
  it('a held cash receipt reverses by mirroring its entry, and 2200 returns to zero', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      await w.reverseRule()
      const sub = await w.offer('A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, '6000000.00', {
        method: 'cash',
        reference: 'C-1',
      })
      expect(r.held).toBe(true)
      await reverse(w, r.receipt.id)
      const [recorded, reversed] = await ledgerOf(tx, w.org.id)
      expect(reversed).toMatchObject({ key: 'receipt:reversed', reverses: recorded?.id })
      expect(await saleBalance(tx, w.org.id, sub, '2200')).toEqual({ ngn: '0.00', amount: '0.00' })
    }))

  it('a reversal still waiting for approval posts nothing, and a refused one posts nothing either', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      await w.reverseRule()
      const sub = await w.offer('A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, DEPOSIT)
      const asked = await w.client(w.tunde.user).client.finance.receipts.reverse({
        id: r.receipt.id,
        reason: 'wrong_subscription',
        note: 'Wrong buyer',
      })
      if (asked.status !== 'pending') throw new Error('expected pending')
      expect(await ledgerOf(tx, w.org.id)).toHaveLength(1)
      await w.client(w.aisha.user).client.approvals.decide({
        requestId: asked.requestId,
        decision: 'reject',
        comment: 'Not now',
      })
      expect(await ledgerOf(tx, w.org.id)).toHaveLength(1)
      // This receipt's reversals only: other test files commit reversals of their own while this runs.
      expect(
        await tx
          .select()
          .from(receiptReversals)
          .where(eq(receiptReversals.receiptId, r.receipt.id)),
      ).toEqual([])
    }))

  it('posting the reversal key again after it ran, under either name, is a no-op', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      await w.reverseRule()
      const sub = await w.offer('A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, DEPOSIT)
      await reverse(w, r.receipt.id)
      const ctx = { organizationId: w.org.id, userId: w.tunde.user.id, name: 'Tunde Ola' }
      const key = { source: 'receipt' as const, id: r.receipt.id }
      expect(await post(tx, ctx, { ...key, event: 'reversed' })).toEqual({ outcome: 'already' })
      expect(await post(tx, ctx, { ...key, event: 'reversed_covered' })).toEqual({
        outcome: 'already',
      })
      expect(await ledgerOf(tx, w.org.id)).toHaveLength(2)
    }))

  it('reversing a receipt twice is refused by the service and posts one reversal', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      await w.reverseRule()
      const sub = await w.offer('A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, DEPOSIT)
      await reverse(w, r.receipt.id)
      await expect(reverse(w, r.receipt.id)).rejects.toThrow()
      expect((await ledgerOf(tx, w.org.id)).map((e) => e.key)).toEqual([
        'receipt:recorded',
        'receipt:reversed',
      ])
    }))
})

describe('books started in the middle of a run', () => {
  it('the refund due takes every counted receipt, those before the start included, and still balances', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      await w.setTerms({ percent: '0.00', clause: null }, { percent: '0.00', clause: null })
      const sub = await w.offer('A-02', w.adaeze.id)
      await w.record(w.tunde.user, sub, '10000000.00')
      await startBooks(tx, w.org, w.victoria.id, { startOn: START })
      await w.record(w.tunde.user, sub, '5000000.00', { reference: 'TRF-2' })
      await w.endWithRefund(sub, 'cancelled')
      const entries = await ledgerOf(tx, w.org.id)
      expect(entries.map((e) => e.key)).toEqual(['receipt:recorded', 'refund:due'])
      expect(entries[1]?.lines).toEqual(['Dr 2200 15000000.00', 'Cr 2220 15000000.00'])
      expect(await trialBalance(w)).toEqual(['0.00'])
    }))
})

/** The last day of `day`'s month: the only days a lock can be set through (0057). */
function monthEnd(day: string): string {
  const [y, m] = day.split('-').map(Number)
  return new Date(Date.UTC(y ?? 0, m ?? 1, 0)).toISOString().slice(0, 10)
}

describe('a closed date refuses with CONFLICT and rolls the source back', () => {
  const counts = async (w: PostingWorld) => ({
    receipts: (await w.tx.select().from(receipts).where(eq(receipts.organizationId, w.org.id)))
      .length,
    refunds: (await w.tx.select().from(refunds).where(eq(refunds.organizationId, w.org.id))).length,
    payments: (
      await w.tx.select().from(refundPayments).where(eq(refundPayments.organizationId, w.org.id))
    ).length,
    ledger: await ledgerRowCount(w.tx, w.org.id),
  })
  /** Locks the started company's books through the end of this month (covers today). */
  const lockThisMonth = (w: PostingWorld) =>
    setLockForTest(w.tx, w.org, w.victoria.id, monthEnd(TODAY))
  /** Receipts can't predate their sale, so the sale is made older (test-only, behind the guards). */
  const ageSale = async (w: PostingWorld) => {
    // Needs a superuser or GRANT SET ON PARAMETER session_replication_role (test DB only).
    await w.tx.execute(sql`set local session_replication_role = replica`)
    await w.tx.execute(sql`update subscriptions set subscribed_on = subscribed_on - 70
      where organization_id = ${w.org.id}`)
    await w.tx.execute(sql`set local session_replication_role = origin`)
  }
  /** The last day of last month: a month back from today always sits after a start 62 days ago. */
  const lastMonthEnd = addDays(TODAY, -Number(TODAY.slice(8)))

  it('a receipt dated on the locked day is refused, and the day after posts', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      await startBooks(tx, w.org, w.victoria.id, {
        startOn: addDays(TODAY, -62),
        lockedThrough: lastMonthEnd,
      })
      const sub = await w.offer('A-02', w.adaeze.id)
      await ageSale(w)
      const before = await counts(w)
      await expect(
        w.record(w.tunde.user, sub, '1000000.00', { receivedOn: lastMonthEnd }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'books_locked' } })
      expect(await counts(w)).toEqual(before)
      await w.record(w.tunde.user, sub, '1000000.00', { receivedOn: addDays(lastMonthEnd, 1) })
      expect((await ledgerOf(tx, w.org.id)).map((e) => e.entryDate)).toEqual([
        addDays(lastMonthEnd, 1),
      ])
    }))

  it('a receipt dated on the start day is refused once the opening balances are sent, the next day posts', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      const start = addDays(TODAY, -3)
      await startBooks(tx, w.org, w.victoria.id, { startOn: start })
      const sub = await w.offer('A-02', w.adaeze.id)
      await ageSale(w)
      await expect(
        w.record(w.tunde.user, sub, '1000000.00', { receivedOn: start }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'books_before_start' } })
      expect((await counts(w)).receipts).toBe(0)
      await w.record(w.tunde.user, sub, '1000000.00', { receivedOn: addDays(start, 1) })
      expect(await ledgerOf(tx, w.org.id)).toHaveLength(1)
    }))

  it('a refund due dated on a locked day is refused and leaves no refund', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      await w.setTerms({ percent: '0.00', clause: null }, { percent: '0.00', clause: null })
      const sub = await w.paidSale('A-02')
      await lockThisMonth(w)
      const before = await counts(w)
      await expect(tx.transaction(() => w.endWithRefund(sub, 'cancelled'))).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'books_locked' },
      })
      expect(await counts(w)).toEqual(before)
    }))

  it('a refund payment dated on a locked day is refused and leaves no payment', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      await w.setTerms({ percent: '0.00', clause: null }, { percent: '0.00', clause: null })
      const sub = await w.paidSale('A-02')
      const { refundId } = await w.endWithRefund(sub, 'cancelled')
      await lockThisMonth(w)
      const before = await counts(w)
      await expect(w.pay(w.tunde.user, refundId, '1000000.00')).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'books_locked' },
      })
      expect(await counts(w)).toEqual(before)
    }))

  it('a reversal approved on a locked day fails, leaving the receipt recorded and no reversal', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      await w.reverseRule()
      const sub = await w.offer('A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, DEPOSIT)
      await lockThisMonth(w)
      await expect(reverse(w, r.receipt.id)).rejects.toThrow()
      const [still] = await tx.select().from(receipts).where(eq(receipts.id, r.receipt.id))
      expect(still?.status).toBe('recorded')
      // This receipt's reversals only: other test files commit reversals of their own while this runs.
      expect(
        await tx
          .select()
          .from(receiptReversals)
          .where(eq(receiptReversals.receiptId, r.receipt.id)),
      ).toEqual([])
      expect(await ledgerOf(tx, w.org.id)).toHaveLength(1)
      const [req] = await tx
        .select()
        .from(approvalRequests)
        .where(eq(approvalRequests.subjectId, r.receipt.id))
      expect(req?.status).not.toBe('approved')
    }))
})

describe('a refund paid in a different currency or amount', () => {
  const rejected = async (w: PostingWorld, run: () => Promise<unknown>) => {
    const before = await ledgerRowCount(w.tx, w.org.id)
    const error = await run().then(
      () => null,
      (e: unknown) => e,
    )
    expect(await ledgerRowCount(w.tx, w.org.id)).toBe(before)
    return error
  }
  const off = { percent: '0.00', clause: null }

  it('a naira refund paid from a pound account is refused and posts nothing', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      await w.setTerms(off, off)
      const sub = await w.paidSale('A-02')
      const { refundId } = await w.endWithRefund(sub, 'cancelled')
      const fx = { rate: '1960.000000', source: 'cbn_official' as const, date: TODAY }
      const error = await rejected(w, () =>
        w.pay(w.tunde.user, refundId, '1000.00', { account: w.vgGbp, fx }),
      )
      expect(error).toMatchObject({ code: expect.stringMatching(/BAD_REQUEST|CONFLICT/) })
    }))

  it('a pound refund paid from a naira account is refused and posts nothing', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      await w.setTerms(off, off)
      const sub = await w.paidSale('A-02', { fx: '1960.000000' })
      const { refundId } = await w.endWithRefund(sub, 'cancelled')
      const error = await rejected(w, () => w.pay(w.tunde.user, refundId, '1000.00'))
      expect(error).toMatchObject({ code: expect.stringMatching(/BAD_REQUEST|CONFLICT/) })
    }))

  it('paying more than is owed is refused and posts nothing', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      await w.setTerms(off, off)
      const sub = await w.paidSale('A-02')
      const { refundId, quote } = await w.endWithRefund(sub, 'cancelled')
      const error = await rejected(w, () =>
        w.pay(w.tunde.user, refundId, (Number(quote.due) + 0.01).toFixed(2)),
      )
      expect(error).toMatchObject({ code: expect.stringMatching(/BAD_REQUEST|CONFLICT/) })
    }))

  it('a pound refund paid in two parts at two rates leaves 2220 at zero, the difference in 7100', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      await w.setTerms(off, off)
      const sub = await w.paidSale('A-02', { fx: '1960.000000' })
      const { refundId } = await w.endWithRefund(sub, 'cancelled')
      const at = (rate: string) => ({
        account: w.vgGbp,
        fx: { rate, source: 'cbn_official' as const, date: TODAY },
      })
      await w.pay(w.tunde.user, refundId, '4000.00', at('1950.000000'))
      await w.pay(w.tunde.user, refundId, '6000.00', at('1975.500000'))
      const paid = (await ledgerOf(tx, w.org.id)).filter((e) => e.key === 'refund_payment:paid')
      expect(paid.map((e) => e.lines.at(-1))).toEqual(['Cr 7100 40000.00', 'Dr 7100 93000.00'])
      expect(await saleBalance(tx, w.org.id, sub, '2220')).toEqual({ ngn: '0.00', amount: '0.00' })
    }))
})

describe('the role map and bank children', () => {
  const addBank = async (
    w: PostingWorld,
    entityId: string,
    o: { bankName: string; number: string; currency?: string },
  ) => {
    const [a] = await w.tx
      .insert(collectionAccounts)
      .values({
        organizationId: w.org.id,
        entityId,
        bankCode: '035',
        bankName: o.bankName,
        accountName: 'Collections',
        accountNumber: o.number,
        currency: o.currency ?? 'NGN',
        createdByUserId: w.org.owner.id,
      })
      .returning({ id: collectionAccounts.id })
    if (!a) throw new Error('no account')
    return a.id
  }

  const rowsOf = (w: PostingWorld) => ledgerRowCount(w.tx, w.org.id)

  it('a bank account added after the books started gets its own child in the posting’s transaction', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const zenith = await addBank(w, w.victoria.id, {
        bankName: 'Zenith Bank',
        number: '2012345678',
      })
      const sub = await w.offer('A-02', w.adaeze.id)
      await w.record(w.tunde.user, sub, '1000000.00', { account: zenith })
      const [entry] = await ledgerOf(tx, w.org.id, w.victoria.id)
      expect(entry?.lines[0]).toBe(`Dr ${await bankCode(w, zenith)} 1000000.00`)
      expect(await bankCode(w, zenith)).toMatch(/^1100-\d+$/)
      const children = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from ledger_account_companies c
        join ledger_accounts a on a.organization_id = c.organization_id and a.id = c.account_id
        where c.organization_id = ${w.org.id} and a.collection_account_id = ${zenith}
          and c.entity_id <> ${w.victoria.id}`)
      expect(children.rows[0]?.n).toBe(0)
    }))

  it('a bank child archived behind the screens refuses the receipt in words and rolls it back', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      await tx.execute(sql`update ledger_accounts
        set archived_at = now(), archived_by_user_id = ${w.org.owner.id}
        where organization_id = ${w.org.id} and collection_account_id = ${w.wema}`)
      const before = await rowsOf(w)
      await expect(
        tx.transaction(() => w.record(w.tunde.user, sub, '1000000.00')),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'ledger_account_archived' },
        message: expect.stringMatching(/^1100-\d+ Wema Bank ··6789 is archived/),
      })
      expect(await rowsOf(w)).toBe(before)
      expect(await tx.select().from(receipts).where(eq(receipts.subscriptionId, sub))).toEqual([])
    }))

  it('two companies with the same bank name and number each post to their own child', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const twin = await addBank(w, w.parkview.id, { bankName: 'Wema Bank', number: '0123456789' })
      const parkviewSale = await w.parkviewSaleWithFee()
      const mine = await w.offer('A-02', w.adaeze.id)
      await w.record(w.tunde.user, parkviewSale, '1000000.00', { account: twin })
      await w.record(w.tunde.user, mine, '2000000.00')
      const [vg] = await ledgerOf(tx, w.org.id, w.victoria.id)
      const [pk] = await ledgerOf(tx, w.org.id, w.parkview.id)
      expect(await bankCode(w, twin)).not.toBe(await bankCode(w, w.wema))
      expect(vg?.lines[0]).toBe(`Dr ${await bankCode(w, w.wema)} 2000000.00`)
      expect(pk?.lines[0]).toBe(`Dr ${await bankCode(w, twin)} 1000000.00`)
      expect(pk?.number).toBe(1)
      expect(vg?.number).toBe(1)
    }))

  it('a collection account of the other company is refused on a sale and posts nothing', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const before = await rowsOf(w)
      await expect(
        w.record(w.tunde.user, sub, '1000000.00', { account: w.access }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'account_not_company' } })
      expect(await rowsOf(w)).toBe(before)
    }))

  it('a missing role for a line the receipt needs fails and rolls back; one it doesn’t need is harmless', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const feeSale = await w.parkviewSaleWithFee()
      const plain = await w.offer('A-02', w.adaeze.id)
      // Needs a superuser or GRANT SET ON PARAMETER session_replication_role (test DB only).
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`delete from ledger_posting_roles
        where organization_id = ${w.org.id} and role = 'buyer_charges_held'`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await w.record(w.tunde.user, plain, '1000000.00')
      await expect(
        tx.transaction(() => w.record(w.tunde.user, feeSale, '30000000.00', { account: w.access })),
      ).rejects.toThrow(/No ledger account for/)
      expect(await ledgerOf(tx, w.org.id)).toHaveLength(1)
      expect(await tx.select().from(receipts).where(eq(receipts.subscriptionId, feeSale))).toEqual(
        [],
      )
    }))
})

describe('cross-organization and cross-company posting attempts', () => {
  const ctxFor = (w: PostingWorld) => ({
    organizationId: w.org.id,
    userId: w.tunde.user.id,
    name: 'Tunde Ola',
  })

  it('another organization’s refund, refund payment and reversal keys are refused and write nothing', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const other = await postingWorld(tx)
      await other.reverseRule()
      await other.setTerms({ percent: '0.00', clause: null }, { percent: '0.00', clause: null })
      const sub = await other.paidSale('A-02')
      const { refundId } = await other.endWithRefund(sub, 'cancelled')
      await other.pay(other.tunde.user, refundId, '1000000.00')
      const [paid] = await tx
        .select()
        .from(refundPayments)
        .where(eq(refundPayments.refundId, refundId))
      const [rct] = await tx.select().from(receipts).where(eq(receipts.subscriptionId, sub))
      const before = await ledgerRowCount(tx, w.org.id)
      const keys = [
        { source: 'refund' as const, id: refundId, event: 'due' as const },
        { source: 'refund_payment' as const, id: paid?.id ?? '', event: 'paid' as const },
        { source: 'receipt' as const, id: rct?.id ?? '', event: 'reversed' as const },
      ]
      for (const key of keys) {
        await expect(tx.transaction((t) => post(t, ctxFor(w), key))).rejects.toThrow(/no /)
      }
      expect(await ledgerRowCount(tx, w.org.id)).toBe(before)
    }))

  it('a company with no books row posts nothing while its sibling with started books does', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const victoriaSale = await w.offer('A-03', w.adaeze.id)
      const pv = await w.parkviewSaleWithFee()
      // Needs a superuser or GRANT SET ON PARAMETER session_replication_role (test DB only).
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`delete from books_settings
        where organization_id = ${w.org.id} and entity_id = ${w.parkview.id}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await w.record(w.tunde.user, pv, '1000000.00', { account: w.access })
      await w.record(w.tunde.user, victoriaSale, '1000000.00')
      const entries = await ledgerOf(tx, w.org.id)
      expect(entries.map((e) => e.entityId)).toEqual([w.victoria.id])
    }))
})

describe('the same key inside one transaction', () => {
  const ctx = (w: PostingWorld) => ({
    organizationId: w.org.id,
    userId: w.tunde.user.id,
    name: 'Tunde Ola',
  })

  it('a refund due and a refund payment each post once however often they are asked for', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      await w.setTerms({ percent: '0.00', clause: null }, { percent: '0.00', clause: null })
      const sub = await w.paidSale('A-02')
      await startBooks(tx, w.org, w.victoria.id, { startOn: START })
      const { refundId } = await w.endWithRefund(sub, 'cancelled')
      await w.pay(w.tunde.user, refundId, '1000000.00')
      const [paid] = await tx
        .select()
        .from(refundPayments)
        .where(eq(refundPayments.refundId, refundId))
      const due = { source: 'refund' as const, id: refundId, event: 'due' as const }
      const pay = { source: 'refund_payment' as const, id: paid?.id ?? '', event: 'paid' as const }
      const outcomes = await tx.transaction(async (t) => [
        (await post(t, ctx(w), due)).outcome,
        (await post(t, ctx(w), due)).outcome,
        (await post(t, ctx(w), pay)).outcome,
        (await post(t, ctx(w), pay)).outcome,
      ])
      expect(outcomes).toEqual(['already', 'already', 'already', 'already'])
      expect((await ledgerOf(tx, w.org.id)).map((e) => [e.number, e.key])).toEqual([
        [1, 'refund:due'],
        [2, 'refund_payment:paid'],
      ])
    }))

  it('a fresh key asked for twice in one transaction posts once and the second call sees its link', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      const sub = await w.offer('A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, '1000000.00')
      await startBooks(tx, w.org, w.victoria.id, { startOn: START })
      const key = { source: 'receipt' as const, id: r.receipt.id, event: 'recorded' as const }
      const outcomes = await tx.transaction(async (t) => [
        (await post(t, ctx(w), key)).outcome,
        (await post(t, ctx(w), key)).outcome,
      ])
      expect(outcomes).toEqual(['posted', 'already'])
      expect((await ledgerOf(tx, w.org.id)).map((e) => e.number)).toEqual([1])
    }))
})

describe('the Lagos day of a reversal across midnight', () => {
  /** A receipt reversed before the books started, its reversal moved to `at`, then posted. */
  async function reversedAt(w: PostingWorld, at: string, amount: string, reference: string) {
    const sub = await w.offer('A-02', w.adaeze.id)
    const r = await w.record(w.tunde.user, sub, amount, { reference })
    await reverse(w, r.receipt.id)
    // Needs a superuser or GRANT SET ON PARAMETER session_replication_role (test DB only).
    await w.tx.execute(sql`set local session_replication_role = replica`)
    await w.tx.execute(sql`update receipt_reversals set created_at = ${at}::timestamptz
      where organization_id = ${w.org.id} and receipt_id = ${r.receipt.id}`)
    await w.tx.execute(sql`set local session_replication_role = origin`)
    return r.receipt.id
  }
  const post1 = (w: PostingWorld, id: string) =>
    tx2(w, () =>
      post(
        w.tx,
        { organizationId: w.org.id, userId: w.tunde.user.id, name: 'Tunde Ola' },
        {
          source: 'receipt',
          id,
          event: 'reversed',
        },
      ),
    )
  const tx2 = <T>(w: PostingWorld, fn: () => Promise<T>) => w.tx.transaction(fn)
  /**
   * The receipt inside the opening balances (a covered link), so its reversal posts fresh and
   * only the reversal's own day is tested. Without it the reversal would post the receipt first
   * (slice 3: no link after the start is a record the catch-up hasn't reached).
   */
  const cover = (w: PostingWorld, id: string) =>
    w.tx.insert(postingLinks).values({
      organizationId: w.org.id,
      entityId: w.victoria.id,
      sourceType: 'receipt',
      sourceId: id,
      event: 'recorded',
      outcome: 'covered',
    })

  it('23:30 UTC on 31 December is 1 January in Lagos, and a lock through 31 December does not hold it', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      await w.reverseRule()
      const id = await reversedAt(w, '2026-12-31T23:30:00Z', '1000000.00', 'A')
      await startBooks(tx, w.org, w.victoria.id, { startOn: START })
      await cover(w, id)
      await setLockForTest(tx, w.org, w.victoria.id, '2026-12-31')
      expect(await post1(w, id)).toMatchObject({ outcome: 'posted' })
      const [entry] = await ledgerOf(tx, w.org.id)
      expect(entry).toMatchObject({ key: 'receipt:reversed_covered', entryDate: '2027-01-01' })
    }))

  it('22:59 UTC on 31 December is still 31 December in Lagos, so the lock refuses it', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      await w.reverseRule()
      const id = await reversedAt(w, '2026-12-31T22:59:00Z', '1000000.00', 'A')
      await startBooks(tx, w.org, w.victoria.id, { startOn: START })
      await cover(w, id)
      await setLockForTest(tx, w.org, w.victoria.id, '2026-12-31')
      await expect(post1(w, id)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'books_locked' },
      })
      expect(await ledgerOf(tx, w.org.id)).toEqual([])
    }))

  it('23:30 UTC on a month end after the start is the 1st in Lagos, dating the entry in the next month', () =>
    withRollback(async (tx) => {
      // START moves with TODAY, so a fixed month end eventually falls inside the opening
      // balances; take the first month end after the start instead.
      const end = monthEndOf(START) > START ? monthEndOf(START) : monthEndOf(addDays(START, 1))
      const w = await postingWorld(tx, { started: false })
      await w.reverseRule()
      const id = await reversedAt(w, `${end}T23:30:00Z`, '1000000.00', 'A')
      await startBooks(tx, w.org, w.victoria.id, { startOn: START })
      await cover(w, id)
      await post1(w, id)
      const [entry] = await ledgerOf(tx, w.org.id)
      expect(entry?.entryDate).toBe(addDays(end, 1))
    }))
})
