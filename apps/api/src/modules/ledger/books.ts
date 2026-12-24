import { ORPCError } from '@orpc/server'
import { addDays, dueDateText } from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { conflict } from '@/lib/errors'

// A company's books (decisions 0057 and 0063; Finance slice 2 plan §5). `post` reads the row FOR
// SHARE, so a month being locked (slice 6) waits for postings in flight and a posting waits for a
// lock in flight; nothing posts until `started_at`. Dates are Lagos days; "on or before" is
// inclusive for both the start and the lock.

export type Books = {
  ledgerStartOn: string | null
  openingSentAt: Date | null
  startedAt: Date | null
  lockedThrough: string | null
}

/**
 * The company's posting lock key. Live postings hold it shared (they never wait on each other);
 * slice 3's catch-up takes it exclusively per batch, so it never races a live posting.
 */
export function companyLockKey(organizationId: SQL | string, entityId: SQL | string) {
  return sql`hashtextextended('ledger:' || (${organizationId})::uuid::text || ':' || (${entityId})::uuid::text, 0)`
}

/** The books row, FOR SHARE; null when the company has none (ledger never opened). */
export async function readBooks(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
): Promise<Books | null> {
  const result = await tx.execute<{
    ledger_start_on: string | null
    opening_sent_at: string | null
    started_at: string | null
    locked_through: string | null
  }>(sql`
    select ledger_start_on::text, opening_sent_at, started_at, locked_through::text
    from books_settings
    where organization_id = ${organizationId} and entity_id = ${entityId}
    for share
  `)
  const row = result.rows[0]
  if (!row) return null
  return {
    ledgerStartOn: row.ledger_start_on,
    openingSentAt: row.opening_sent_at ? new Date(row.opening_sent_at) : null,
    startedAt: row.started_at ? new Date(row.started_at) : null,
    lockedThrough: row.locked_through,
  }
}

export type BooksClosed = 'books_locked' | 'books_before_start'

/**
 * Why `on` can't take an entry or a source dated then, or null. The lock refuses on or before
 * `locked_through`; the start refuses on or before `ledger_start_on` once the opening balances
 * are sent (0057's freeze), except opening sources, which are dated exactly the start.
 */
export function closedFor(books: Books | null, on: string, opening = false): BooksClosed | null {
  if (!books) return null
  if (books.lockedThrough && on <= books.lockedThrough) return 'books_locked'
  if (books.openingSentAt && books.ledgerStartOn && !opening && on <= books.ledgerStartOn) {
    return 'books_before_start'
  }
  return null
}

/** The refusal a person sees, naming the first day they can use. */
export function booksClosedError(books: Books, reason: BooksClosed) {
  if (reason === 'books_locked') {
    const until = dueDateText(books.lockedThrough ?? '')
    return conflict(
      'books_locked',
      `The books are locked through ${until}. Pick a later day, or ask Finance to reopen the month.`,
    )
  }
  const start = dueDateText(books.ledgerStartOn ?? '')
  return conflict(
    'books_before_start',
    `The books in Vento Real Estate start after ${start}. Money from before then is in the opening balances.`,
  )
}

/** For callers (approval executes) that turn a closed date into StaleError. */
export function isBooksClosed(error: unknown): boolean {
  if (!(error instanceof ORPCError) || error.code !== 'CONFLICT') return false
  const reason = (error.data as { reason?: unknown } | undefined)?.reason
  return reason === 'books_locked' || reason === 'books_before_start'
}

/** Refuses a source dated in a closed part of the company's books; passes with no books row. */
export async function assertOpen(
  tx: DbOrTx,
  input: { organizationId: string; entityId: string; on: string; opening?: boolean },
): Promise<void> {
  const books = await readBooks(tx, input.organizationId, input.entityId)
  const reason = closedFor(books, input.on, input.opening)
  if (books && reason) throw booksClosedError(books, reason)
}

/** Goods received never wait (0063): the first day the books can take, from `on`. */
export function firstOpenDay(books: Books, on: string): string {
  const after = [books.ledgerStartOn, books.lockedThrough]
    .filter((d): d is string => d !== null)
    .map((d) => addDays(d, 1))
  return [on, ...after].reduce((a, b) => (b > a ? b : a))
}
