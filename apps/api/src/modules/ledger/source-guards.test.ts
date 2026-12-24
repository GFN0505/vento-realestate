import { randomUUID } from 'node:crypto'
import { ORPCError } from '@orpc/server'
import { addDays, dueDateText as dueText, subscriptionRef } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { StaleError } from '@/approvals/errors'
import type { DbOrTx } from '@/db/client'
import { approvalRequests, booksSettings, receiptReversals, receipts, refunds } from '@/db/schema'
import { isGuardViolation, isUniqueViolation } from '@/lib/errors'
import { recordRefundDue } from '@/modules/payments/refunds/record-due'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { ledgerReady, startBooks } from '@/test/factories'
import { ledgerOf, monthEndOf, type PostingWorld, postingWorld, START } from './posting.test-world'
import { sourceClosedError } from './seam'

// 0091 and the four payments call sites (Finance slice 2 plan §3, §9, §10): receipts, reversals,
// refunds and refund payments dated in a locked month, or on or before the start once the
// opening balances are sent, are refused by the service in the books' words (StaleError inside
// an approval), and by the database for a write that skips the service. A company with no books,
// or whose openings aren't sent, takes them as before.

const LOCKED = monthEndOf(TODAY)
/** Victoria Gardens' books locked through this month (as slice 6's lock will). */
const lockToday = (w: PostingWorld) =>
  w.tx
    .update(booksSettings)
    .set({ lockedThrough: LOCKED })
    .where(
      and(eq(booksSettings.organizationId, w.org.id), eq(booksSettings.entityId, w.victoria.id)),
    )

/** Runs `write` and returns the error it raised (the transaction is then aborted). */
async function raised(write: () => Promise<unknown>): Promise<unknown> {
  try {
    await write()
  } catch (error) {
    return error
  }
  throw new Error('expected the write to be refused')
}

/** A copy of row `id` of `table` with `changes`, inserted raw: every other guard already passed. */
function cloneRow(tx: DbOrTx, table: string, id: string, changes: Record<string, unknown>) {
  return tx.execute(sql`
    insert into ${sql.identifier(table)}
    select (jsonb_populate_record(null::${sql.identifier(table)},
      to_jsonb(t) || jsonb_build_object('id', uuidv7()) || ${JSON.stringify(changes)}::jsonb)).*
    from ${sql.identifier(table)} t where t.id = ${id}
  `)
}

async function receiptCount(w: PostingWorld) {
  const rows = await w.tx
    .select({ id: receipts.id })
    .from(receipts)
    .where(and(eq(receipts.organizationId, w.org.id), eq(receipts.entityId, w.victoria.id)))
  return rows.length
}

const lockedWords = (until: string) =>
  `The books are locked through ${until}. Pick a later day, or ask Finance to reopen the month.`

describe('receipts', () => {
  it('refuses a receipt dated in a locked month in the books’ words, and records nothing', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      await lockToday(w)
      await expect(w.record(w.tunde.user, sub, '1000000.00')).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'books_locked' },
        message: lockedWords(dueText(LOCKED)),
      })
      expect(await receiptCount(w)).toBe(0)
    }))

  it('takes a receipt on the start day until the openings are sent, then refuses it', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      const sub = await w.offer('A-02', w.adaeze.id)
      await ledgerReady(tx, w.org)
      await setBooks(tx, w, { ledgerStartOn: TODAY, openingSentAt: null })
      await expect(w.record(w.tunde.user, sub, '1000000.00')).resolves.toBeTruthy()
      await setBooks(tx, w, { ledgerStartOn: TODAY, openingSentAt: new Date() })
      await expect(
        w.record(w.tunde.user, sub, '500000.00', { reference: 'TRF-2' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'books_before_start' } })
      expect(await receiptCount(w)).toBe(1)
    }))

  it('the database refuses one written directly into a locked month, mapped to the same words', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, '1000000.00')
      await lockToday(w)
      const error = await raised(() =>
        cloneRow(tx, 'receipts', r.receipt.id, {
          number: 900,
          request_key: null,
          pdf_file_id: null,
          emailed_at: null,
        }),
      )
      expect(isGuardViolation(error, 'ledger_source_open')).toBe(true)
      expect(sourceClosedError(error)).toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'books_locked' },
        message: lockedWords(dueText(LOCKED)),
      })
    }))
  it('lets an opening receipt dated in a locked month through (its entry is dated the start)', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, '1000000.00')
      await lockToday(w)
      const error = await raised(() =>
        cloneRow(tx, 'receipts', r.receipt.id, {
          number: null,
          kind: 'opening',
          request_key: null,
          pdf_file_id: null,
          emailed_at: null,
        }),
      ).catch((e) => e)
      // Whatever else refuses an opening written this way, it is not the open-date guard.
      expect(isGuardViolation(error, 'ledger_source_open')).toBe(false)
    }))
})

describe('receipt reversals', () => {
  it('a reversal approved into a locked day expires its request and reverses nothing', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, '1000000.00')
      await w.reverseRule()
      const out = await w.client(w.tunde.user).client.finance.receipts.reverse({
        id: r.receipt.id,
        reason: 'wrong_subscription',
        note: 'Wrong buyer',
      })
      if (out.status !== 'pending') throw new Error('expected pending')
      await lockToday(w)
      await expect(
        w.client(w.aisha.user).client.approvals.decide({
          requestId: out.requestId,
          decision: 'approve',
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' })
      const [req] = await tx
        .select({ status: approvalRequests.status })
        .from(approvalRequests)
        .where(eq(approvalRequests.id, out.requestId))
      expect(req?.status).toBe('expired')
      const reversals = await tx
        .select()
        .from(receiptReversals)
        .where(eq(receiptReversals.receiptId, r.receipt.id))
      expect(reversals).toEqual([])
    }))

  it('the database refuses a reversal row written on a locked day', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, '1000000.00')
      await w.reverseRule()
      const out = await w.client(w.tunde.user).client.finance.receipts.reverse({
        id: r.receipt.id,
        reason: 'wrong_subscription',
        note: 'Wrong buyer',
      })
      if (out.status !== 'pending') throw new Error('expected pending')
      await lockToday(w)
      const error = await raised(() =>
        tx.insert(receiptReversals).values({
          organizationId: w.org.id,
          receiptId: r.receipt.id,
          reason: 'wrong_subscription',
          note: 'Wrong buyer',
          requestedByUserId: w.tunde.user.id,
          approvalRequestId: out.requestId,
          approvedBy: [],
        }),
      )
      expect(isGuardViolation(error, 'ledger_source_open')).toBe(true)
    }))
})

describe('refunds due', () => {
  it('an ending dated in a locked month: StaleError inside an approval, CONFLICT at once', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const sub = await w.paidSale('A-02')
      const q = await w.quote(sub, 'cancelled')
      if (!q) throw new Error('no quote')
      const endingId = await w.end(sub, 'cancelled')
      await lockToday(w)
      const s = await w.saleOf(sub)
      const due = (inApproval: boolean) =>
        tx.transaction((inner) =>
          recordRefundDue(inner, w.seam, { ...s, number: subscriptionRef(s.number) }, q, {
            id: endingId,
            endedOn: TODAY,
            inApproval,
          }),
        )
      const stale = await raised(() => due(true))
      expect(stale).toBeInstanceOf(StaleError)
      expect((stale as StaleError).note).toBe(lockedWords(dueText(LOCKED)))
      const closed = await raised(() => due(false))
      expect(closed).toBeInstanceOf(ORPCError)
      expect(closed).toMatchObject({ code: 'CONFLICT', data: { reason: 'books_locked' } })
    }))

  it('the database refuses a refund written directly for an ending in a locked month', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const sub = await w.paidSale('A-02')
      const q = await w.quote(sub, 'cancelled')
      if (!q) throw new Error('no quote')
      const endingId = await w.end(sub, 'cancelled')
      await lockToday(w)
      const error = await raised(() =>
        tx.insert(refunds).values({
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
      expect(isGuardViolation(error, 'ledger_source_open')).toBe(true)
    }))
})

describe('refund payments', () => {
  it('refuses a payment dated in a locked month; the database refuses one written directly', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const sub = await w.paidSale('A-02')
      const { refundId } = await w.endWithRefund(sub, 'cancelled')
      const first = await w.pay(w.tunde.user, refundId, '100000.00')
      await lockToday(w)
      await expect(
        w.pay(w.tunde.user, refundId, '100000.00', { requestKey: randomUUID() }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'books_locked' } })
      const error = await raised(() =>
        cloneRow(tx, 'refund_payments', first.payment.id, {
          request_key: randomUUID(),
          amount: '1.00',
          amount_ngn: '1.00',
        }),
      )
      expect(isGuardViolation(error, 'ledger_source_open')).toBe(true)
    }))
})

describe('the source guard', () => {
  it('passes a company with no books row; the lock day is inclusive, the day after open', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      const check = (entity: string, on: string) =>
        tx.execute(sql`select ledger_source_open(${w.org.id}, ${entity}, ${on}::date, 'a test')`)
      await expect(check(randomUUID(), '2000-01-01')).resolves.toBeTruthy()
      await startBooks(tx, w.org, w.victoria.id, { startOn: START, lockedThrough: LOCKED })
      await expect(check(w.victoria.id, addDays(LOCKED, 1))).resolves.toBeTruthy()
      const error = await raised(() => check(w.victoria.id, LOCKED))
      expect(isGuardViolation(error, 'ledger_source_open')).toBe(true)
    }))

  it('a record can’t carry both reversal events, in links or in entries', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, '1000000.00')
      await tx.execute(sql`insert into posting_links
        (organization_id, entity_id, source_type, source_id, event, outcome)
        values (${w.org.id}, ${w.victoria.id}, 'receipt', ${r.receipt.id}, 'reversed', 'empty')`)
      const link = await raised(() =>
        tx.execute(sql`insert into posting_links
          (organization_id, entity_id, source_type, source_id, event, outcome)
          values (${w.org.id}, ${w.victoria.id}, 'receipt', ${r.receipt.id}, 'reversed_covered', 'empty')`),
      )
      expect(isUniqueViolation(link, 'posting_links_one_reversal')).toBe(true)
    }))

  it('a second reversal entry for one record is refused by the entries’ own index', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, '1000000.00')
      const [recorded] = await ledgerOf(tx, w.org.id, w.victoria.id)
      const entry = (event: string, number: number, reverses: string | null) =>
        tx.execute(sql`insert into journal_entries
          (organization_id, entity_id, number, entry_date, source_type, source_id, event,
            description, reverses_entry_id, line_count)
          values (${w.org.id}, ${w.victoria.id}, ${number}, ${TODAY}, 'receipt', ${r.receipt.id},
            ${event}::ledger_event, 'Test', ${reverses}::uuid, 2)`)
      await entry('reversed_covered', 901, null)
      const error = await raised(() => entry('reversed', 902, recorded?.id ?? null))
      expect(isUniqueViolation(error, 'journal_entries_one_reversal')).toBe(true)
    }))
})

async function setBooks(
  tx: DbOrTx,
  w: PostingWorld,
  values: { ledgerStartOn: string; openingSentAt: Date | null },
) {
  await tx
    .update(booksSettings)
    .set(values)
    .where(
      and(eq(booksSettings.organizationId, w.org.id), eq(booksSettings.entityId, w.victoria.id)),
    )
}
