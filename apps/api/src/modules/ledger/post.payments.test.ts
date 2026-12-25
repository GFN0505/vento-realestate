import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { ledgerAccounts, postingLinks, receipts, refundPayments, refunds } from '@/db/schema'
import { isGuardViolation } from '@/lib/errors'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { startBooks } from '@/test/factories'
import { DEPOSIT } from '../payments/receipts.test-world'
import {
  breakAccount,
  ledgerOf,
  ledgerRowCount,
  type PostingWorld,
  postingWorld,
  saleBalance,
} from './posting.test-world'
import { post } from './seam'

// Posting through the real services (Finance slice 2 plan §9, "Posting"): the golden figures for
// receipts, reversals, refunds due and refund payments, the covered paths, and atomicity.

async function bank(w: PostingWorld, collectionAccountId: string) {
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
}

describe('receipts post', () => {
  it('RCT with a legal fee: Dr the bank account, Cr 2200 and 2210 with sale, buyer and project, JE-0001 in its company', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const vg = await w.offer('A-02', w.adaeze.id)
      await w.record(w.tunde.user, vg, '1000000.00')
      const sub = await w.parkviewSaleWithFee()
      const r = await w.record(w.tunde.user, sub, '29750000.00', { account: w.access })
      const [entry, ...rest] = await ledgerOf(tx, w.org.id, w.parkview.id)
      expect(rest).toEqual([])
      expect(entry).toMatchObject({
        number: 1,
        entryDate: TODAY,
        key: 'receipt:recorded',
        postedBy: w.tunde.user.id,
        lines: [
          `Dr ${await bank(w, w.access)} 29750000.00`,
          'Cr 2200 25500000.00',
          'Cr 2210 4250000.00',
        ],
      })
      const [dr, held] = entry?.rows ?? []
      expect(dr).toMatchObject({ collection_account_id: w.access, project_id: w.pv.id })
      expect(held).toMatchObject({
        subscription_id: sub,
        contact_id: w.adaeze.id,
        project_id: w.pv.id,
      })
      const [link] = await tx
        .select()
        .from(postingLinks)
        .where(eq(postingLinks.sourceId, r.receipt.id))
      expect(link).toMatchObject({ outcome: 'posted', entryId: entry?.id, event: 'recorded' })
      expect((await ledgerOf(tx, w.org.id, w.victoria.id)).map((e) => e.number)).toEqual([1])
    }))

  it('a foreign receipt posts at its own rate both sides: £12,600 at ₦1,960 = ₦24,696,000.00', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const sub = await w.offer('A-02', w.chidi.id, { fx: { rate: '1960.000000' } })
      await w.record(w.tunde.user, sub, '12600.00', w.gbp('1960.000000'))
      const [entry] = await ledgerOf(tx, w.org.id)
      expect(entry?.lines).toEqual([
        `Dr ${await bank(w, w.vgGbp)} 24696000.00 GBP 12600.00 @1960.000000`,
        'Cr 2200 24696000.00 GBP 12600.00 @1960.000000',
      ])
      expect(await ledgerOf(tx, w.org.id, w.parkview.id)).toEqual([])
    }))

  it('held cash posts the same as any receipt', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, '6000000.00', {
        method: 'cash',
        reference: 'CASH-1',
      })
      expect(r.held).toBe(true)
      const [entry] = await ledgerOf(tx, w.org.id)
      expect(entry?.lines).toEqual([`Dr ${await bank(w, w.wema)} 6000000.00`, 'Cr 2200 6000000.00'])
    }))

  it('a reversal mirrors the entry at the original rate, names it, dated its Lagos day, with the reason', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      await w.reverseRule()
      const sub = await w.offer('A-02', w.chidi.id, { fx: { rate: '1960.000000' } })
      const r = await w.record(w.tunde.user, sub, '12600.00', w.gbp('1960.000000'))
      await reverse(w, r.receipt.id)
      const [recorded, reversed] = await ledgerOf(tx, w.org.id)
      expect(reversed).toMatchObject({
        number: 2,
        key: 'receipt:reversed',
        reverses: recorded?.id,
        reason: 'Wrong buyer',
        entryDate: TODAY,
        // Execute runs as the maker; the approver is on the request.
        postedBy: w.tunde.user.id,
        lines: [
          `Cr ${await bank(w, w.vgGbp)} 24696000.00 GBP 12600.00 @1960.000000`,
          'Dr 2200 24696000.00 GBP 12600.00 @1960.000000',
        ],
      })
      expect(await saleBalance(tx, w.org.id, sub, '2200')).toEqual({ ngn: '0.00', amount: '0.00' })
    }))

  it('a covered receipt reverses fresh as reversed_covered; one the catch-up hasn’t reached posts first, then mirrors', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      await w.reverseRule()
      const sub = await w.offer('A-02', w.adaeze.id)
      const covered = await w.record(w.tunde.user, sub, '1000000.00')
      const unlinked = await w.record(w.tunde.user, sub, '2000000.00', { reference: 'TRF-2' })
      expect(await ledgerRowCount(tx, w.org.id)).toBe(0)
      await startBooks(tx, w.org, w.victoria.id, { startOn: '2026-01-31' })
      await tx.insert(postingLinks).values({
        organizationId: w.org.id,
        entityId: w.victoria.id,
        sourceType: 'receipt',
        sourceId: covered.receipt.id,
        event: 'recorded',
        outcome: 'covered',
      })
      await reverse(w, covered.receipt.id)
      await reverse(w, unlinked.receipt.id)
      const entries = await ledgerOf(tx, w.org.id)
      const wema = await bank(w, w.wema)
      expect(entries.map((e) => [e.key, e.reverses, e.lines])).toEqual([
        ['receipt:reversed_covered', null, [`Cr ${wema} 1000000.00`, 'Dr 2200 1000000.00']],
        ['receipt:recorded', null, [`Dr ${wema} 2000000.00`, 'Cr 2200 2000000.00']],
        ['receipt:reversed', entries[1]?.id, [`Cr ${wema} 2000000.00`, 'Dr 2200 2000000.00']],
      ])
      expect(entries[1]?.entryDate).toBe(TODAY)
      expect(await saleBalance(tx, w.org.id, sub, '2200')).toEqual({
        ngn: '1000000.00',
        amount: '1000000.00',
      })
    }))

  it('a receipt whose key posted nothing writes nothing for its reversal either', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      await w.reverseRule()
      const sub = await w.offer('A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, '1000000.00')
      await startBooks(tx, w.org, w.victoria.id, { startOn: '2026-01-31' })
      const link = { organizationId: w.org.id, entityId: w.victoria.id, sourceId: r.receipt.id }
      await tx
        .insert(postingLinks)
        .values({ ...link, sourceType: 'receipt', event: 'recorded', outcome: 'empty' })
      await reverse(w, r.receipt.id)
      const links = await tx
        .select()
        .from(postingLinks)
        .where(eq(postingLinks.sourceId, r.receipt.id))
      // No ORDER BY: rows from one transaction can come back in either order.
      const pairs = [...links]
        .sort((a, b) => a.event.localeCompare(b.event))
        .map((l) => [l.event, l.outcome])
      expect(pairs).toEqual([
        ['recorded', 'empty'],
        ['reversed', 'empty'],
      ])
      expect(await ledgerOf(tx, w.org.id)).toEqual([])
    }))
})

describe('refunds post', () => {
  it('SUB-0098: ₦28,000,000 received, 15% kept → Dr 2200, Cr 2220 ₦23,800,000 and 4100 ₦4,200,000; 2200 clears', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      await w.setTerms({ percent: '15.00', clause: '9.2' }, { percent: '15.00', clause: '9.3' })
      const sub = await w.paidSale('A-02')
      await w.record(w.tunde.user, sub, '2500000.00', { reference: 'TRF-2' })
      const { endingId } = await w.endWithRefund(sub, 'cancelled')
      const entries = await ledgerOf(tx, w.org.id)
      const due = entries.at(-1)
      expect(due).toMatchObject({
        key: 'refund:due',
        entryDate: TODAY,
        lines: ['Dr 2200 28000000.00', 'Cr 2220 23800000.00', 'Cr 4100 4200000.00'],
      })
      expect(endingId).toBeTruthy()
      expect(await saleBalance(tx, w.org.id, sub, '2200')).toEqual({ ngn: '0.00', amount: '0.00' })
    }))

  it('a foreign plan: one 2200 line per receipt at its rate, 2220 and 4100 at the sale’s, the difference to 7100', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      await w.setTerms({ percent: '15.00', clause: null }, { percent: '15.00', clause: null })
      const sub = await w.paidSale('A-02', { fx: '1960.000000' })
      await w.record(w.tunde.user, sub, '5000.00', { ...w.gbp('1950.000000'), reference: 'TRF-2' })
      await w.endWithRefund(sub, 'cancelled')
      const due = (await ledgerOf(tx, w.org.id)).at(-1)
      expect(due?.lines).toEqual([
        'Dr 2200 19600000.00 GBP 10000.00 @1960.000000',
        'Dr 2200 9750000.00 GBP 5000.00 @1950.000000',
        'Cr 2220 24990000.00 GBP 12750.00 @1960.000000',
        'Cr 4100 4410000.00 GBP 2250.00 @1960.000000',
        'Dr 7100 50000.00',
      ])
      expect(await saleBalance(tx, w.org.id, sub, '2200')).toEqual({ ngn: '0.00', amount: '0.00' })
    }))

  it('a refund payment: NGN bank against 2220; foreign at the refund’s rate, the bank at its own naira, 7100 between', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      await w.setTerms({ percent: '0.00', clause: null }, { percent: '0.00', clause: null })
      const naira = await w.paidSale('A-02')
      const { refundId } = await w.endWithRefund(naira, 'cancelled')
      await w.pay(w.tunde.user, refundId, '10000000.00')
      const pound = await w.paidSale('A-03', { fx: '1960.000000' })
      const foreign = await w.endWithRefund(pound, 'cancelled')
      const fx = { rate: '1970.000000', source: 'cbn_official' as const, date: TODAY }
      await w.pay(w.tunde.user, foreign.refundId, '5000.00', { account: w.vgGbp, fx })
      const [ngnPaid, gbpPaid] = (await ledgerOf(tx, w.org.id)).filter(
        (e) => e.key === 'refund_payment:paid',
      )
      expect(ngnPaid?.lines).toEqual([
        'Dr 2220 10000000.00',
        `Cr ${await bank(w, w.wema)} 10000000.00`,
      ])
      expect(gbpPaid?.lines).toEqual([
        'Dr 2220 9800000.00 GBP 5000.00 @1960.000000',
        `Cr ${await bank(w, w.vgGbp)} 9850000.00 GBP 5000.00 @1970.000000`,
        'Dr 7100 50000.00',
      ])
    }))
})

describe('a failed posting rolls its source back', () => {
  /** Runs `fn` in a savepoint; true when the line guard refused the posting. */
  const fails = (w: PostingWorld, fn: () => Promise<unknown>) =>
    w.tx
      .transaction(async () => {
        await fn()
      })
      .then(
        () => false,
        (e: unknown) => isGuardViolation(e, 'journal_lines_valid'),
      )

  it('the receipt, the reversal’s approval, the ending and the refund payment', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      await w.reverseRule()
      await w.setTerms({ percent: '0.00', clause: null }, { percent: '0.00', clause: null })
      const kept = await w.paidSale('A-02')
      const toEnd = await w.paidSale('A-03')
      const { refundId } = await w.endWithRefund(toEnd, 'cancelled')
      const toEnd2 = await w.paidSale('C-01')
      const [rct] = await tx.select().from(receipts).where(eq(receipts.subscriptionId, kept))
      await breakAccount(w, '2200')
      await breakAccount(w, '2220')
      expect(
        await fails(w, () => w.record(w.tunde.user, kept, '1000.00', { reference: 'X' })),
      ).toBe(true)
      expect(await fails(w, () => reverse(w, rct?.id ?? ''))).toBe(true)
      expect(await fails(w, () => w.endWithRefund(toEnd2, 'cancelled'))).toBe(true)
      expect(await fails(w, () => w.pay(w.tunde.user, refundId, '1000.00'))).toBe(true)
      const count = async (t: typeof receipts | typeof refundPayments | typeof refunds) =>
        (await tx.select().from(t).where(eq(t.organizationId, w.org.id))).length
      expect(await count(receipts)).toBe(3)
      expect(await count(refunds)).toBe(1)
      expect(await count(refundPayments)).toBe(0)
      const [still] = await tx
        .select()
        .from(receipts)
        .where(eq(receipts.id, rct?.id ?? ''))
      expect(still?.status).toBe('recorded')
    }))
})

describe('isolation', () => {
  it('another organization’s record never posts here, and nothing is written', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const other = await postingWorld(tx)
      const sub = await other.offer('A-02', other.adaeze.id)
      const r = await other.record(other.tunde.user, sub, DEPOSIT)
      const before = await ledgerRowCount(tx, w.org.id)
      const ctx = { organizationId: w.org.id, userId: w.tunde.user.id, name: 'Tunde Ola' }
      await expect(
        tx.transaction((t) =>
          post(t, ctx, { source: 'receipt', id: r.receipt.id, event: 'recorded' }),
        ),
      ).rejects.toThrow(/no receipt/)
      expect(await ledgerRowCount(tx, w.org.id)).toBe(before)
      const theirs = await ledgerOf(tx, other.org.id)
      expect(theirs.every((e) => e.entityId === other.victoria.id)).toBe(true)
      const links = await tx
        .select()
        .from(postingLinks)
        .where(
          and(eq(postingLinks.organizationId, w.org.id), eq(postingLinks.sourceId, r.receipt.id)),
        )
      expect(links).toEqual([])
    }))
})
