import { and, asc, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { auditEvents, receiptAllocations, receipts, scheduleRows, subscriptions } from '@/db/schema'
import { isCheckViolation, isGuardViolation, isUniqueViolation } from '@/lib/errors'
import { withRollback } from '@/test/db'
import { subscriptionMoney } from './money-read'
import { importOpeningPositions, undoOpeningPositions } from './opening-positions'
import { AS_AT, importedWorld, TODAY } from './opening-positions.test-world'

// Opening positions (payments slice 3, Sales slice 5 plan §8): paid before Vento Real Estate,
// one `opening` line per imported sale, allocated oldest due first. Posting is the ledger's
// (ledger/post.openings.test.ts): here the books haven't started, so nothing is posted.

async function lines(tx: DbOrTx, subscriptionId: string) {
  return tx
    .select({ label: scheduleRows.label, amount: receiptAllocations.amount })
    .from(receiptAllocations)
    .innerJoin(scheduleRows, eq(scheduleRows.id, receiptAllocations.scheduleRowId))
    .where(eq(receiptAllocations.subscriptionId, subscriptionId))
    .orderBy(asc(scheduleRows.position))
}

async function received(tx: DbOrTx, orgId: string, id: string, currency = 'NGN') {
  return (await subscriptionMoney(tx, orgId, [{ id, currency }], TODAY)).get(id)
}

describe('importOpeningPositions', () => {
  it('makes one opening line, allocated oldest first, with no number, method or account', () =>
    withRollback(async (tx) => {
      const w = await importedWorld(tx)
      const s = await w.sale()
      const rows = [
        {
          subscriptionId: s.subscriptionId,
          amount: '40000000.00',
          currency: 'NGN' as const,
          asAt: AS_AT,
        },
      ]
      const out = await importOpeningPositions(tx, w.ctx, w.job.id, rows, { today: TODAY })
      expect(out).toEqual({
        count: 1,
        totals: [{ currency: 'NGN', amount: '40000000.00' }],
        completed: [],
      })
      const [r, ...more] = await tx
        .select()
        .from(receipts)
        .where(eq(receipts.subscriptionId, s.subscriptionId))
      expect(more).toEqual([])
      expect(r).toMatchObject({
        kind: 'opening',
        number: null,
        method: null,
        collectionAccountId: null,
        bankReference: null,
        receivedOn: AS_AT,
        amount: '40000000.00',
        amountNgn: '40000000.00',
        status: 'recorded',
        importJobId: w.job.id,
        pdfFileId: null,
        emailedAt: null,
      })
      // ₦25,500,000 deposit, five instalments of ₦2,479,167, then ₦2,104,165 of the sixth.
      expect(await lines(tx, s.subscriptionId)).toEqual([
        { label: 'Deposit', amount: '25500000.00' },
        ...[1, 2, 3, 4, 5].map((n) => ({ label: `Instalment ${n}`, amount: '2479167.00' })),
        { label: 'Instalment 6', amount: '2104165.00' },
      ])
      const posted = await tx.execute<{ n: number }>(
        sql`select count(*)::int as n from posting_links where organization_id = ${w.org.id}`,
      )
      expect(posted.rows[0]?.n).toBe(0)
    }))

  it('is counted by the money read', () =>
    withRollback(async (tx) => {
      const w = await importedWorld(tx)
      const s = await w.sale()
      await importOpeningPositions(tx, w.ctx, w.job.id, [
        { subscriptionId: s.subscriptionId, amount: '40000000.00', currency: 'NGN', asAt: AS_AT },
      ])
      expect(await received(tx, w.org.id, s.subscriptionId)).toMatchObject({
        received: '40000000.00',
        balance: '45000000.00',
        depositPaid: true,
        credit: '0.00',
      })
    }))

  it('moves a sale paid in full to completed', () =>
    withRollback(async (tx) => {
      const w = await importedWorld(tx)
      const s = await w.sale()
      const out = await importOpeningPositions(tx, w.ctx, w.job.id, [
        { subscriptionId: s.subscriptionId, amount: '85000000.00', currency: 'NGN', asAt: AS_AT },
      ])
      expect(out.completed).toEqual([s.subscriptionId])
      const [sub] = await tx
        .select({ status: subscriptions.status })
        .from(subscriptions)
        .where(eq(subscriptions.id, s.subscriptionId))
      expect(sub?.status).toBe('completed')
    }))

  it('keeps a pound sale’s figure in pounds at the sale’s own rate', () =>
    withRollback(async (tx) => {
      const w = await importedWorld(tx)
      const s = await w.sale({ currency: 'GBP', contractPrice: '250000.00', fxRate: '1960.000000' })
      await importOpeningPositions(tx, w.ctx, w.job.id, [
        { subscriptionId: s.subscriptionId, amount: '100000.00', currency: 'GBP', asAt: AS_AT },
      ])
      const [r] = await tx
        .select()
        .from(receipts)
        .where(eq(receipts.subscriptionId, s.subscriptionId))
      expect(r).toMatchObject({
        currency: 'GBP',
        amount: '100000.00',
        fxRate: '1960.000000',
        fxRateSource: 'cbn_official',
        amountNgn: '196000000.00',
      })
    }))

  it('refuses more than the schedule owes', () =>
    withRollback(async (tx) => {
      const w = await importedWorld(tx)
      const s = await w.sale()
      const out = importOpeningPositions(tx, w.ctx, w.job.id, [
        { subscriptionId: s.subscriptionId, amount: '85000000.01', currency: 'NGN', asAt: AS_AT },
      ])
      await expect(out).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'paid_over_total' },
      })
    }))

  it('lets the database refuse a second opening on one sale', () =>
    withRollback(async (tx) => {
      const w = await importedWorld(tx)
      const s = await w.sale()
      const row = {
        subscriptionId: s.subscriptionId,
        amount: '1000000.00',
        currency: 'NGN' as const,
        asAt: AS_AT,
      }
      await importOpeningPositions(tx, w.ctx, w.job.id, [row])
      const second = await tx
        .transaction((inner) => importOpeningPositions(inner, w.ctx, w.job.id, [row]))
        .catch((e: unknown) => e)
      expect(isUniqueViolation(second, 'receipts_one_opening_per_subscription')).toBe(true)
    }))

  it('refuses a sale this import didn’t add, as NOT_FOUND across organizations', () =>
    withRollback(async (tx) => {
      const w = await importedWorld(tx)
      const other = await importedWorld(tx)
      const theirs = await other.sale()
      const out = importOpeningPositions(tx, w.ctx, w.job.id, [
        { subscriptionId: theirs.subscriptionId, amount: '1000.00', currency: 'NGN', asAt: AS_AT },
      ])
      await expect(out).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('writes one audit event with counts and totals only', () =>
    withRollback(async (tx) => {
      const w = await importedWorld(tx)
      const a = await w.sale()
      const b = await w.sale()
      await importOpeningPositions(tx, w.ctx, w.job.id, [
        { subscriptionId: a.subscriptionId, amount: '1000000.00', currency: 'NGN', asAt: AS_AT },
        { subscriptionId: b.subscriptionId, amount: '2000000.00', currency: 'NGN', asAt: AS_AT },
      ])
      const events = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'finance.opening_position.imported'),
          ),
        )
      expect(events).toHaveLength(1)
      expect(events[0]?.targetLabel).toBe(w.vg.name)
      expect(events[0]?.metadata).toMatchObject({
        jobId: w.job.id,
        count: 2,
        totals: [{ currency: 'NGN', amount: '3000000.00' }],
      })
      expect(JSON.stringify(events[0])).not.toMatch(/Imported Buyer|\+234/)
    }))
})

describe('undoOpeningPositions', () => {
  it('deletes the openings and their allocations inside the undoing transaction', () =>
    withRollback(async (tx) => {
      const w = await importedWorld(tx)
      const s = await w.sale()
      await importOpeningPositions(tx, w.ctx, w.job.id, [
        { subscriptionId: s.subscriptionId, amount: '40000000.00', currency: 'NGN', asAt: AS_AT },
      ])
      await w.markImported()
      await w.markUndone()
      const out = await undoOpeningPositions(tx, w.ctx, w.job.id)
      expect(out).toEqual({ count: 1, totals: [{ currency: 'NGN', amount: '40000000.00' }] })
      expect(
        await tx.select().from(receipts).where(eq(receipts.subscriptionId, s.subscriptionId)),
      ).toEqual([])
      expect(await lines(tx, s.subscriptionId)).toEqual([])
      expect(await received(tx, w.org.id, s.subscriptionId)).toMatchObject({ received: '0.00' })
    }))

  it('is refused by the database outside the undoing transaction', () =>
    withRollback(async (tx) => {
      const w = await importedWorld(tx)
      const s = await w.sale()
      await importOpeningPositions(tx, w.ctx, w.job.id, [
        { subscriptionId: s.subscriptionId, amount: '40000000.00', currency: 'NGN', asAt: AS_AT },
      ])
      await w.markImported()
      const out = await tx
        .transaction((inner) => undoOpeningPositions(inner, w.ctx, w.job.id))
        .catch((e: unknown) => e)
      expect(isGuardViolation(out, 'payments_history_kept')).toBe(true)
      expect(await received(tx, w.org.id, s.subscriptionId)).toMatchObject({
        received: '40000000.00',
      })
    }))

  it('keeps an opening’s shape: the job, no method, no number', () =>
    withRollback(async (tx) => {
      const w = await importedWorld(tx)
      const s = await w.sale()
      await importOpeningPositions(tx, w.ctx, w.job.id, [
        { subscriptionId: s.subscriptionId, amount: '1000000.00', currency: 'NGN', asAt: AS_AT },
      ])
      const [r] = await tx
        .select()
        .from(receipts)
        .where(eq(receipts.subscriptionId, s.subscriptionId))
      if (!r) throw new Error('no opening')
      const { id: _id, createdAt: _c, updatedAt: _u, ...copy } = r
      const tries = [
        { ...copy, kind: 'receipt' as const, number: 9001 },
        { ...copy, importJobId: null },
        { ...copy, method: 'bank_transfer' as const },
      ]
      for (const values of tries) {
        const error = await tx
          .transaction((inner) => inner.insert(receipts).values(values))
          .catch((e: unknown) => e)
        expect(isCheckViolation(error, 'receipts_kind_fields')).toBe(true)
      }
    }))

  it('never moves an opening’s status: no reversal', () =>
    withRollback(async (tx) => {
      const w = await importedWorld(tx)
      const s = await w.sale()
      await importOpeningPositions(tx, w.ctx, w.job.id, [
        { subscriptionId: s.subscriptionId, amount: '1000000.00', currency: 'NGN', asAt: AS_AT },
      ])
      const error = await tx
        .transaction((inner) =>
          inner
            .update(receipts)
            .set({ status: 'reversed', reversedAt: new Date() })
            .where(eq(receipts.subscriptionId, s.subscriptionId)),
        )
        .catch((e: unknown) => e)
      expect(isGuardViolation(error, 'receipts_flow')).toBe(true)
    }))

  it('audits an undo sale by sale, with ids and figures only', () =>
    withRollback(async (tx) => {
      const w = await importedWorld(tx)
      const s = await w.sale()
      await importOpeningPositions(tx, w.ctx, w.job.id, [
        { subscriptionId: s.subscriptionId, amount: '40000000.00', currency: 'NGN', asAt: AS_AT },
      ])
      await w.markImported()
      await w.markUndone()
      await undoOpeningPositions(tx, w.ctx, w.job.id)
      const [event] = await tx
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'finance.opening_position.undone'),
          ),
        )
      expect(event?.metadata).toMatchObject({
        count: 1,
        openings: [
          { subscriptionId: s.subscriptionId, amount: '40000000.00', currency: 'NGN', asAt: AS_AT },
        ],
      })
    }))
})
