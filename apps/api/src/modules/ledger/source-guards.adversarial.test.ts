import { randomUUID } from 'node:crypto'
import { addDays } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { approvalRequests, booksSettings, receiptReversals } from '@/db/schema'
import { isGuardViolation, isUniqueViolation } from '@/lib/errors'
import { booksOpenOrStale, closedOr } from '@/modules/payments/ledger-seam'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createOrganization, startBooks } from '@/test/factories'
import { ledgerOf, monthEndOf, type PostingWorld, postingWorld, START } from './posting.test-world'
import { sourceClosedError } from './seam'

// 0091 adversarially (Finance slice 2 plan §3, §9, §10; decisions 0057 and 0063): the boundary
// days of the guard function, NULL dates, a reversal row on the lock day against the day after
// (the Lagos day of created_at), the one-reversal indexes in the other order, the StaleError and
// CONFLICT mappings, and isolation across companies and organizations.

const LOCKED = monthEndOf(TODAY)

async function raised(write: () => Promise<unknown>): Promise<unknown> {
  try {
    await write()
  } catch (error) {
    return error
  }
  throw new Error('expected the write to be refused')
}

/** Inside a savepoint, so the transaction survives the refusal. */
const attempt = (tx: DbOrTx, write: (inner: DbOrTx) => Promise<unknown>) =>
  raised(() => tx.transaction((inner) => write(inner)))

const check = (tx: DbOrTx, org: string, entity: string, on: string | null) =>
  tx.execute(sql`select ledger_source_open(${org}, ${entity}, ${on}::date, 'a test')`)

function cloneRow(tx: DbOrTx, table: string, id: string, changes: Record<string, unknown>) {
  return tx.execute(sql`
    insert into ${sql.identifier(table)}
    select (jsonb_populate_record(null::${sql.identifier(table)},
      to_jsonb(t) || jsonb_build_object('id', uuidv7()) || ${JSON.stringify(changes)}::jsonb)).*
    from ${sql.identifier(table)} t where t.id = ${id}
  `)
}

const setBooks = (
  tx: DbOrTx,
  w: PostingWorld,
  values: Partial<typeof booksSettings.$inferInsert>,
) =>
  tx
    .update(booksSettings)
    .set(values)
    .where(
      and(eq(booksSettings.organizationId, w.org.id), eq(booksSettings.entityId, w.victoria.id)),
    )

describe('the guard function at its boundaries', () => {
  it('lock day inclusive, the day after open; start day refused only once the openings are sent', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      await startBooks(tx, w.org, w.victoria.id, { startOn: START, lockedThrough: LOCKED })
      const on = (d: string) => check(tx, w.org.id, w.victoria.id, d)
      expect(isGuardViolation(await attempt(tx, () => on(LOCKED)), 'ledger_source_open')).toBe(true)
      await expect(on(addDays(LOCKED, 1))).resolves.toBeTruthy()
      await setBooks(tx, w, { lockedThrough: null })
      expect(isGuardViolation(await attempt(tx, () => on(START)), 'ledger_source_open')).toBe(true)
      await expect(on(addDays(START, 1))).resolves.toBeTruthy()
    }))

  it('names the lock before the start when both refuse, and a NULL date passes the function', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      await startBooks(tx, w.org, w.victoria.id, { startOn: START, lockedThrough: LOCKED })
      const error = await attempt(tx, () => check(tx, w.org.id, w.victoria.id, START))
      expect(sourceClosedError(error)).toMatchObject({ data: { reason: 'books_locked' } })
      await expect(check(tx, w.org.id, w.victoria.id, null)).resolves.toBeTruthy()
    }))

  it('reads the books of its own organization and company only', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      await startBooks(tx, w.org, w.victoria.id, { startOn: START, lockedThrough: LOCKED })
      const other = await createOrganization(tx)
      await expect(check(tx, other.id, w.victoria.id, LOCKED)).resolves.toBeTruthy()
      await expect(check(tx, w.org.id, w.parkview.id, LOCKED)).resolves.toBeTruthy()
    }))
})

describe('the triggers on raw writes', () => {
  it('an opening receipt dated before the start is skipped, a live one is not', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      const sub = await w.offer('A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, '1000000.00')
      await startBooks(tx, w.org, w.victoria.id, { startOn: START })
      const before = addDays(START, -20)
      const live = await attempt(tx, (inner) =>
        cloneRow(inner, 'receipts', r.receipt.id, {
          number: 901,
          request_key: null,
          pdf_file_id: null,
          emailed_at: null,
          received_on: before,
        }),
      )
      expect(isGuardViolation(live, 'ledger_source_open')).toBe(true)
      const opening = await attempt(tx, (inner) =>
        cloneRow(inner, 'receipts', r.receipt.id, {
          number: 902,
          request_key: null,
          pdf_file_id: null,
          emailed_at: null,
          received_on: before,
          kind: 'opening',
        }),
      )
      // Whatever else refuses an opening written this way, it is not the open-date guard.
      expect(isGuardViolation(opening, 'ledger_source_open')).toBe(false)
    }))

  it('a refund payment with a NULL date is refused as a missing value, not waved through', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const sub = await w.paidSale('A-02')
      const { refundId } = await w.endWithRefund(sub, 'cancelled')
      const first = await w.pay(w.tunde.user, refundId, '100000.00')
      await setBooks(tx, w, { lockedThrough: LOCKED })
      const error = (await attempt(tx, (inner) =>
        cloneRow(inner, 'refund_payments', first.payment.id, {
          request_key: randomUUID(),
          amount: '1.00',
          amount_ngn: '1.00',
          paid_on: null,
        }),
      )) as { cause?: { code?: string } }
      expect(error.cause?.code).toBe('23502')
    }))

  it('a reversal row on the lock day (Lagos) is refused, the next Lagos day allowed', () =>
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
      await setBooks(tx, w, { lockedThrough: LOCKED })
      const row = (createdAt: Date) => (inner: DbOrTx) =>
        inner.insert(receiptReversals).values({
          organizationId: w.org.id,
          receiptId: r.receipt.id,
          reason: 'wrong_subscription',
          note: 'Wrong buyer',
          requestedByUserId: w.tunde.user.id,
          approvalRequestId: out.requestId,
          approvedBy: [],
          createdAt,
        })
      // Lagos is UTC+1: 22:59:59Z on the lock day is its last second, 23:00:00Z the next day.
      const lastSecond = new Date(`${LOCKED}T22:59:59Z`)
      const nextDay = new Date(`${LOCKED}T23:00:00Z`)
      const refused = await attempt(tx, row(lastSecond))
      expect(isGuardViolation(refused, 'ledger_source_open')).toBe(true)
      const allowed = await attempt(tx, row(nextDay)).catch((e) => e)
      expect(isGuardViolation(allowed, 'ledger_source_open')).toBe(false)
    }))
})

describe('one reversal per record, in the other order', () => {
  it('refuses reversed_covered after reversed on entries, and reversed after reversed_covered on links', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, '1000000.00')
      const [recorded] = await ledgerOf(tx, w.org.id, w.victoria.id)
      const entry = (event: string, number: number, reverses: string | null) => (inner: DbOrTx) =>
        inner.execute(sql`insert into journal_entries
          (organization_id, entity_id, number, entry_date, source_type, source_id, event,
            description, reverses_entry_id, line_count)
          values (${w.org.id}, ${w.victoria.id}, ${number}, ${TODAY}, 'receipt', ${r.receipt.id},
            ${event}::ledger_event, 'Test', ${reverses}::uuid, 2)`)
      await entry('reversed', 910, recorded?.id ?? null)(tx)
      const second = await attempt(tx, entry('reversed_covered', 911, null))
      expect(isUniqueViolation(second, 'journal_entries_one_reversal')).toBe(true)
      const link = (event: string) => (inner: DbOrTx) =>
        inner.execute(sql`insert into posting_links
          (organization_id, entity_id, source_type, source_id, event, outcome)
          values (${w.org.id}, ${w.victoria.id}, 'receipt', ${r.receipt.id}, ${event}::ledger_event, 'empty')`)
      await link('reversed_covered')(tx)
      const other = await attempt(tx, link('reversed'))
      expect(isUniqueViolation(other, 'posting_links_one_reversal')).toBe(true)
    }))

  it('lets a recorded and a reversed entry share a record, and another record take its own reversal', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      const sub = await w.offer('A-02', w.adaeze.id)
      const a = await w.record(w.tunde.user, sub, '1000000.00', { reference: 'A' })
      const b = await w.record(w.tunde.user, sub, '2000000.00', { reference: 'B' })
      const link = (id: string) =>
        tx.execute(sql`insert into posting_links
          (organization_id, entity_id, source_type, source_id, event, outcome)
          values (${w.org.id}, ${w.victoria.id}, 'receipt', ${id}, 'reversed', 'empty')`)
      await expect(link(a.receipt.id)).resolves.toBeTruthy()
      await expect(link(b.receipt.id)).resolves.toBeTruthy()
    }))
})

describe('the mapping inside and outside an approval', () => {
  it('a reversal run at once into a locked day is a CONFLICT, in an approval a StaleError', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      await setBooks(tx, w, { lockedThrough: LOCKED })
      const input = { organizationId: w.org.id, entityId: w.victoria.id, on: TODAY }
      const stale = await raised(() => booksOpenOrStale(tx, input, true))
      expect(stale).toMatchObject({ name: 'StaleError', note: expect.stringContaining('locked') })
      const closed = await raised(() => booksOpenOrStale(tx, input, false))
      expect(closed).toMatchObject({ code: 'CONFLICT', data: { reason: 'books_locked' } })
      await expect(
        booksOpenOrStale(tx, { ...input, on: addDays(LOCKED, 1) }, true),
      ).resolves.toBeUndefined()
    }))

  it('a reversal approved on the start day (openings sent) expires the request: books_before_start', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx, { started: false })
      const sub = await w.offer('A-02', w.adaeze.id)
      const r = await w.record(w.tunde.user, sub, '1000000.00')
      await w.reverseRule()
      const out = await w.client(w.tunde.user).client.finance.receipts.reverse({
        id: r.receipt.id,
        reason: 'wrong_subscription',
        note: 'Wrong buyer',
      })
      if (out.status !== 'pending') throw new Error('expected pending')
      await startBooks(tx, w.org, w.victoria.id, { startOn: TODAY })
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
      expect(await ledgerOf(tx, w.org.id, w.victoria.id)).toHaveLength(0)
    }))

  it('turns only the source guard’s refusal into the books’ words; any other error passes unchanged', () => {
    const other = new Error('boom')
    expect(closedOr(other)).toBe(other)
    expect(closedOr(other, true)).toBe(other)
    expect(sourceClosedError(other)).toBeNull()
    expect(sourceClosedError(null)).toBeNull()
  })

  it('a different organization’s id never trips the guard of this one', () =>
    withRollback(async (tx) => {
      const w = await postingWorld(tx)
      await setBooks(tx, w, { lockedThrough: LOCKED })
      const other = await createOrganization(tx)
      await expect(
        booksOpenOrStale(
          tx,
          { organizationId: other.id, entityId: w.victoria.id, on: TODAY },
          false,
        ),
      ).resolves.toBeUndefined()
    }))
})
