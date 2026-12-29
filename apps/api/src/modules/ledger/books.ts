import { ORPCError } from '@orpc/server'
import {
  addDays,
  booksBeforeStartMessage,
  dueDateText,
  MONTHS,
  monthLockedMessage,
  monthLockedNoDayMessage,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { conflict, guardDetail, isGuardViolation } from '@/lib/errors'

// A company's books (decisions 0057 and 0063; Finance slice 2 plan §5). `post` reads the row FOR
// SHARE, so a month being locked (slice 6) waits for postings in flight and a posting waits for a
// lock in flight; nothing posts until `started_at`. Dates are Lagos days; "on or before" is
// inclusive for both the start and the lock.

export type Books = {
  /** The company's name, for the refusals (slice 3 copy). */
  companyName: string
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

/**
 * The books row, FOR SHARE (the books row only: the company's name is read with it, unlocked);
 * null when the company has none (ledger never opened). Reads that only show the books (a
 * draft's problems, inside consistentRead's read-only transaction, where FOR SHARE is refused)
 * pass `{ lock: false }`; anything that writes on the strength of it keeps the lock.
 */
export async function readBooks(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
  options: { lock: boolean } = { lock: true },
): Promise<Books | null> {
  const result = await tx.execute<{
    company_name: string
    ledger_start_on: string | null
    opening_sent_at: string | null
    started_at: string | null
    locked_through: string | null
  }>(sql`
    select e.name as company_name, b.ledger_start_on::text, b.opening_sent_at, b.started_at,
      b.locked_through::text
    from books_settings b
    join entities e on e.organization_id = b.organization_id and e.id = b.entity_id
    where b.organization_id = ${organizationId} and b.entity_id = ${entityId}
    ${options.lock ? sql`for share of b` : sql``}
  `)
  const row = result.rows[0]
  if (!row) return null
  return {
    companyName: row.company_name,
    ledgerStartOn: row.ledger_start_on,
    openingSentAt: row.opening_sent_at ? new Date(row.opening_sent_at) : null,
    startedAt: row.started_at ? new Date(row.started_at) : null,
    lockedThrough: row.locked_through,
  }
}

export type BooksClosed = 'books_locked' | 'books_before_start'

/**
 * Why `on` can't take an entry or a source dated then, or null. The start refuses on or before
 * `ledger_start_on` once the opening balances are sent (0057's freeze), except opening sources,
 * which are dated exactly the start; then the lock refuses on or before `locked_through`.
 */
export function closedFor(books: Books | null, on: string, opening = false): BooksClosed | null {
  if (!books) return null
  // The start first: a day before the books begin is never "locked", it isn't in the books at all.
  if (books.openingSentAt && books.ledgerStartOn && !opening && on <= books.ledgerStartOn) {
    return 'books_before_start'
  }
  if (books.lockedThrough && on <= books.lockedThrough) return 'books_locked'
  return null
}

/**
 * The refusal a person sees: for the lock, the spec's words with the month of `on` (the date
 * typed or checked) and the month after the lock; for the start, the first day the books take.
 */
export function booksClosedError(books: Books, reason: BooksClosed, on: string | null) {
  if (reason === 'books_locked') {
    const message = books.lockedThrough
      ? monthLockedMessage(books.companyName, on, books.lockedThrough)
      : monthLockedNoDayMessage(books.companyName)
    return conflict('books_locked', message)
  }
  const first = books.ledgerStartOn ? dueDateText(addDays(books.ledgerStartOn, 1)) : ''
  return conflict('books_before_start', booksBeforeStartMessage(books.companyName, first))
}

/** The company's books' start date (the day opening entries are dated), or null. */
export async function booksStartOn(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
): Promise<string | null> {
  return (await readBooks(tx, organizationId, entityId))?.ledgerStartOn ?? null
}

/**
 * The company's name while its opening balances wait for approval (sent, not started), else
 * null. A register import with paid to date, or its Undo, is refused then (owner Q1): either
 * would change buyer money held after it was sent. Call after holdBooks: send takes the company
 * lock exclusively, so the answer holds until the caller commits.
 */
export async function openingsWaiting(
  tx: DbOrTx,
  input: { organizationId: string; entityId: string },
): Promise<string | null> {
  const books = await readBooks(tx, input.organizationId, input.entityId)
  return books?.openingSentAt && !books.startedAt ? books.companyName : null
}

/** For callers (approval executes) that turn a closed date into StaleError. */
export function isBooksClosed(error: unknown): boolean {
  if (!(error instanceof ORPCError) || error.code !== 'CONFLICT') return false
  const reason = (error.data as { reason?: unknown } | undefined)?.reason
  return reason === 'books_locked' || reason === 'books_before_start'
}

/**
 * Takes the company's posting lock, shared, and (given `projectId`) the project FOR KEY SHARE.
 * One order everywhere (plan §10 Lock rules): company lock → project → buyer → sale or refund →
 * books_settings → ledger_charts. Every source that posts calls this before any other row lock.
 *  - The company lock: slice 3's catch-up holds it exclusively while it inserts lines.
 *  - The project: a journal line's foreign key takes KEY SHARE on its project at insert, late in
 *    the source's transaction. A money path (receipt, reversal, refund payment) that waited for it
 *    there while holding its buyer or sale could deadlock with a project writer that locks the
 *    project FOR UPDATE first and then those rows (a register import's Undo, an ending). Taking it
 *    here, first, makes the money path wait before it holds anything those writers need. Project
 *    writers (goods received, imports, endings) lock the project FOR UPDATE themselves and pass no
 *    project.
 * Re-taking either later in the same transaction (post does) is a no-op.
 */
export async function holdBooks(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
  projectId?: string,
): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock_shared(${companyLockKey(organizationId, entityId)})`,
  )
  if (projectId) {
    await tx.execute(sql`select 1 from projects
      where organization_id = ${organizationId} and id = ${projectId} for key share`)
  }
}

/**
 * Refuses a source dated in a closed part of the company's books: CONFLICT `books_locked` or
 * `books_before_start`. Passes with no books row. Takes the company lock first (holdBooks).
 */
export async function assertOpen(
  tx: DbOrTx,
  input: { organizationId: string; entityId: string; on: string; opening?: boolean },
): Promise<void> {
  await holdBooks(tx, input.organizationId, input.entityId)
  const books = await readBooks(tx, input.organizationId, input.entityId)
  const reason = closedFor(books, input.on, input.opening)
  if (books && reason) throw booksClosedError(books, reason, input.on)
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
/** A real calendar day ("2026-02-31" is not one). */
function isDay(v: unknown): v is string {
  if (typeof v !== 'string' || !ISO_DAY.test(v)) return false
  const at = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === v
}

/**
 * The hint as 0103 writes it, `{"on": day, "company": name, "date": day typed}`; 0093's without
 * `date`; 0091's plain day before that. Any other shape (`{}`, `[]`, `null`, a stray word) gives
 * no day, so the words leave it out rather than throw.
 */
export function readHint(hint: string): {
  on: string | null
  company: string
  date: string | null
} {
  const fallback = { on: isDay(hint) ? hint : null, company: 'this company', date: null }
  let parsed: unknown
  try {
    parsed = JSON.parse(hint)
  } catch {
    return fallback
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fallback
  const { on, company, date } = parsed as { on?: unknown; company?: unknown; date?: unknown }
  return {
    on: isDay(on) ? on : null,
    company: typeof company === 'string' && company.trim() !== '' ? company : 'this company',
    date: isDay(date) ? date : null,
  }
}

/**
 * The source guard (0103 `ledger_source_open`) as the CONFLICT assertOpen throws, or null for
 * any other error. The service checks first under the same lock, so this maps a forgotten path,
 * in the same words: the hint names the lock or start day, the company and the date typed.
 */
export function sourceClosedError(error: unknown) {
  if (!isGuardViolation(error, 'ledger_source_open')) return null
  const { detail, hint = '' } = guardDetail(error)
  const reason: BooksClosed = detail === 'books_locked' ? 'books_locked' : 'books_before_start'
  const { on, company, date } = readHint(hint)
  if (on === null) {
    return reason === 'books_locked'
      ? conflict(reason, monthLockedNoDayMessage(company))
      : conflict(reason, booksBeforeStartNoDay(company))
  }
  return booksClosedError(
    {
      companyName: company,
      ledgerStartOn: on,
      lockedThrough: on,
      openingSentAt: null,
      startedAt: null,
    },
    reason,
    date,
  )
}

// With no day to name (a hint of the wrong shape): the same advice, without the date.
const booksBeforeStartNoDay = (company: string) =>
  `That day is before the books for ${company} in Vento Real Estate start. Date it later, or ask your accountant to adjust the opening balances.`

/** Goods received never wait (0063): the first day the books can take, from `on`. */
export function firstOpenDay(books: Books, on: string): string {
  const after = [books.ledgerStartOn, books.lockedThrough]
    .filter((d): d is string => d !== null)
    .map((d) => addDays(d, 1))
  return [on, ...after].reduce((a, b) => (b > a ? b : a))
}

const monthOf = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1] ?? iso} ${iso.slice(0, 4)}`

/**
 * Why a delivery posts on a later day than it arrived, or null when it didn't move:
 * "Received 30 Nov 2026 · posted 1 Dec 2026 because November 2026 is locked" (or "… because the
 * books start on 1 Dec 2026"). The lock wins the words when both moved it.
 */
export function movedWords(books: Books, on: string, posted: string): string | null {
  if (posted === on) return null
  const head = `Received ${dueDateText(on)} · posted ${dueDateText(posted)}`
  if (books.lockedThrough && posted === addDays(books.lockedThrough, 1)) {
    return `${head} because ${monthOf(books.lockedThrough)} is locked`
  }
  return `${head} because the books start on ${dueDateText(posted)}`
}
