import { randomUUID } from 'node:crypto'
import { addDays, monthEndBefore, monthLockedMessage } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import {
  approvalRequests,
  journalDrafts,
  journalEntries,
  receiptReversals,
  refunds,
} from '@/db/schema'
import { endingWorld } from '@/modules/sales/ending/ending.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { startBooks } from '@/test/factories'
import { setLockForTest } from '@/test/lock-books'
import { sourceClosedError } from '../books'
import {
  approve,
  draftInput,
  type ManualWorld,
  manualWorld,
  postedJournal,
  reverseInput,
  saveDraft,
  sendInput,
  sentJournal,
} from '../manual/manual.test-world'
import { reverseEntry } from '../manual/reverse'
import { sendDraft } from '../manual/send'
import { monthEndOf, type PostingWorld, postingWorld, START } from '../posting.test-world'

// Every posting path into a locked month, in the spec's words, from the service and from the
// database's own trigger mapped back (Finance slice 6 plan §5 "Refusal words", §9).

/** Why the engine expired request `id`: the note on its `approval.expired` audit event. */
async function expiryNote(tx: DbOrTx, id: string) {
  const { rows } = await tx.execute<{ note: string | null }>(sql`
    select metadata->>'note' as note from audit_events
    where action = 'approval.expired' and metadata->>'approvalRequestId' = ${id}`)
  return rows[0]?.note
}

const T = { timeout: 90_000 }

async function raised(tx: DbOrTx, write: (t: DbOrTx) => Promise<unknown>): Promise<unknown> {
  return tx.transaction(write).then(
    () => {
      throw new Error('expected the write to be refused')
    },
    (error: unknown) => error,
  )
}

describe('manual journals in a locked month', T, () => {
  const DEC = '2026-12-31'
  const lock = (tx: DbOrTx, w: ManualWorld) => setLockForTest(tx, w.org, w.victoria.id, DEC)
  const words = (w: ManualWorld, on: string) => monthLockedMessage(w.victoria.name, on, DEC)

  it('save and send are refused under the date', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const input = draftInput(w)
      await lock(tx, w)
      const refusal = { data: { reason: 'books_locked', field: 'date' } }
      await expect(saveDraft(w.ctx.aisha, input)).rejects.toMatchObject({
        ...refusal,
        message: words(w, input.entryOn),
      })
      await expect(sendDraft(w.ctx.aisha, sendInput(w))).rejects.toMatchObject({
        ...refusal,
        message: words(w, input.entryOn),
      })
    }))

  it('approval after the lock expires, and the draft carries the words', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const { draft, requestId } = await sentJournal(w)
      await lock(tx, w)
      await approve(w.ctx.musa, requestId).catch(() => null)
      expect(await expiryNote(tx, requestId)).toBe(words(w, draft.entryOn))
    }))

  it('a reversal asked for on a locked day is refused in the words', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const posted = await postedJournal(w)
      await lock(tx, w)
      const input = reverseInput(posted.entryId)
      await expect(reverseEntry(w.ctx.aisha, input)).rejects.toMatchObject({
        message: words(w, input.on),
      })
    }))

  it('a reversal waiting when the month locks expires on approval and posts nothing', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const posted = await postedJournal(w)
      await reverseEntry(w.ctx.aisha, reverseInput(posted.entryId))
      await lock(tx, w)
      const [request] = await tx
        .select({ id: approvalRequests.id })
        .from(approvalRequests)
        .where(
          and(
            eq(approvalRequests.organizationId, w.org.id),
            eq(approvalRequests.status, 'pending'),
          ),
        )
      await approve(w.ctx.musa, request?.id ?? '').catch(() => null)
      const [after] = await tx
        .select()
        .from(approvalRequests)
        .where(eq(approvalRequests.id, request?.id ?? ''))
      expect(after?.status).toBe('expired')
      const reversals = await tx
        .select()
        .from(journalEntries)
        .where(eq(journalEntries.reversesEntryId, posted.entryId))
      expect(reversals).toEqual([])
    }))

  it('the database’s refusal of a draft reads the same', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      await lock(tx, w)
      const error = await raised(tx, (t) =>
        t.insert(journalDrafts).values({
          organizationId: w.org.id,
          entityId: w.victoria.id,
          clientKey: randomUUID(),
          entryOn: '2026-12-15',
          description: 'Late',
          createdByUserId: w.aisha.user.id,
        }),
      )
      expect(sourceClosedError(error)?.message).toBe(words(w, '2026-12-15'))
    }))
})

describe('payments in a locked month', T, () => {
  const LOCKED = monthEndOf(TODAY)
  const lock = (tx: DbOrTx, w: PostingWorld) => setLockForTest(tx, w.org, w.victoria.id, LOCKED)
  const words = (w: PostingWorld) => monthLockedMessage(w.victoria.name, TODAY, LOCKED)

  async function askedReversal(w: PostingWorld) {
    const sub = await w.offer('A-02', w.adaeze.id)
    const r = await w.record(w.tunde.user, sub, '1000000.00')
    await w.reverseRule()
    const out = await w.client(w.tunde.user).client.finance.receipts.reverse({
      id: r.receipt.id,
      reason: 'wrong_subscription',
      note: 'Wrong buyer',
    })
    if (out.status !== 'pending') throw new Error('expected pending')
    return { receiptId: r.receipt.id, requestId: out.requestId }
  }

  it('a receipt reversal approved after the lock says why in the words', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const { requestId } = await askedReversal(w)
      await lock(tx, w)
      await w
        .client(w.aisha.user)
        .client.approvals.decide({ requestId, decision: 'approve' })
        .catch(() => null)
      const [request] = await tx
        .select()
        .from(approvalRequests)
        .where(eq(approvalRequests.id, requestId))
      expect(request?.status).toBe('expired')
      expect(await expiryNote(tx, requestId)).toBe(words(w))
    }))

  it('the trigger’s reversal refusal reads the same', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const { receiptId, requestId } = await askedReversal(w)
      await lock(tx, w)
      const error = await raised(tx, (t) =>
        t.insert(receiptReversals).values({
          organizationId: w.org.id,
          receiptId,
          reason: 'wrong_subscription',
          note: 'Wrong buyer',
          requestedByUserId: w.tunde.user.id,
          approvalRequestId: requestId,
          approvedBy: [],
        }),
      )
      expect(sourceClosedError(error)?.message).toBe(words(w))
    }))

  it('a refund payment is refused in the words, by the service and by the trigger', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const sub = await w.paidSale('A-02')
      const { refundId } = await w.endWithRefund(sub, 'cancelled')
      const first = await w.pay(w.tunde.user, refundId, '100000.00')
      await lock(tx, w)
      await expect(
        w.pay(w.tunde.user, refundId, '100000.00', { requestKey: randomUUID() }),
      ).rejects.toMatchObject({ message: words(w) })
      const error = await raised(tx, (t) =>
        t.execute(sql`insert into refund_payments
          select (jsonb_populate_record(null::refund_payments, to_jsonb(p) || jsonb_build_object(
            'id', uuidv7(), 'request_key', ${randomUUID()}::text, 'amount', '1.00',
            'amount_ngn', '1.00'))).*
          from refund_payments p where p.id = ${first.payment.id}`),
      )
      expect(sourceClosedError(error)?.message).toBe(words(w))
    }))

  it('the trigger’s refund-due refusal reads the same', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const sub = await w.paidSale('A-02')
      const q = await w.quote(sub, 'cancelled')
      if (!q) throw new Error('no quote')
      const endingId = await w.end(sub, 'cancelled')
      await lock(tx, w)
      const error = await raised(tx, (t) =>
        t.insert(refunds).values({
          organizationId: w.org.id,
          entityId: w.victoria.id,
          subscriptionId: sub,
          endingId,
          currency: 'NGN',
          received: q.received,
          receivedNgn: q.receivedNgn,
          termsPercent: q.termsPercent,
          kept: q.kept,
          due: q.due,
          keptNgn: q.kept,
          dueNgn: q.due,
        }),
      )
      expect(sourceClosedError(error)?.message).toBe(words(w))
    }))
})

describe('endings and a locked month', T, () => {
  it('an ending waiting when its month locks expires on approval; the sale stays', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      await w.endRule()
      const sub = await w.paidSale('A-02')
      await startBooks(tx, w.org, w.victoria.id, { startOn: START })
      const asked = await w.end(w.grace.user, sub, 'cancelled')
      const requestId = asked.requestId ?? ''
      await setLockForTest(tx, w.org, w.victoria.id, monthEndOf(TODAY))
      await w.approve(w.aisha.user, requestId).catch(() => null)
      await w.approve(w.org.owner, requestId).catch(() => null)
      expect((await w.request(requestId))?.status).toBe('expired')
      expect(await expiryNote(tx, requestId)).toBe(
        monthLockedMessage(w.victoria.name, TODAY, monthEndOf(TODAY)),
      )
      expect(await w.status(sub)).toBe('active')
      expect(await w.endingRow(sub)).toBeNull()
    }))

  it('dated the day after the lock, it can be asked for', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      await w.endRule()
      const sub = await w.paidSale('A-02')
      const locked = monthEndBefore(TODAY)
      await startBooks(tx, w.org, w.victoria.id, { startOn: monthEndBefore(locked) })
      await setLockForTest(tx, w.org, w.victoria.id, locked)
      expect(addDays(locked, 1) <= TODAY).toBe(true)
      const asked = await w.end(w.grace.user, sub, 'cancelled')
      expect(asked.outcome).toBe('sent_for_approval')
    }))

  it('with nothing received it posts nothing, so a lock does not stop it', () =>
    withRollback(async (tx) => {
      const w = await endingWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      await startBooks(tx, w.org, w.victoria.id, { startOn: START })
      await setLockForTest(tx, w.org, w.victoria.id, monthEndOf(TODAY))
      const out = await w.end(w.grace.user, sub, 'cancelled')
      expect(out.outcome).toBe('ended')
    }))
})
