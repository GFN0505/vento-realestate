import {
  addDays,
  alreadyLockedMessage,
  beforeBooksMessage,
  checklistChangedMessage,
  checklistItemsChangedMessage,
  isMonthEnd,
  type LockInput,
  type LockResult,
  lagosTodayIso,
  lockArchivedMessage,
  lockCatchingUpMessage,
  lockCatchUpStoppedMessage,
  lockChangedMessage,
  lockedNotice,
  lockNotStartedMessage,
  lockOpeningsSentMessage,
  lockReasonRequiredMessage,
  type MonthSpan,
  monthNotEndedMessage,
  monthStartOf,
  NOT_MONTH_END_MESSAGE,
  reopenWaitingMessage,
  spanOf,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { consistentRead } from '@/db/consistent-read'
import { periodLocks } from '@/db/schema'
import { badRequest, conflict } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { holdBooks } from '../books'
import { type Company, companyInScopeForRead } from '../openings/round'
import { type ChecklistRun, seenOf } from './checklist/run'
import { checksFor } from './checklist-read'
import { companyLockFor, pendingReopen } from './status'

// **Lock through** a month-end (Finance slice 6 plan §5 "Lock", decisions 0063 and 0075):
// Accounting edit, no approval (locking only restricts).
//   1. The company in scope and live; `through` a month-end.
//   2. The close checklist for the span, worked out before the write transaction in its own
//      read, so postings are never held back while it runs.
//   3. Open items need a reason; more open than the person saw is refused, so they see the list.
//   4. The write: the company's posting lock shared (holdBooks), then the books row FOR UPDATE.
//      That waits only for postings already in flight (each holds the row FOR SHARE); every
//      later posting sees the new date. Never the company lock exclusively.
//   5. Re-checked under the lock: started; the catch-up finished and not stopped; the lock as
//      seen; after the start; the month ended in Lagos; no reopen waiting.
//   6. The event, then the date (0103's guard checks the pair), then the audit.
// `books_settings.version` stays: it guards the Books settings form, which never writes the lock.

export type LockCtx = ServiceContext

type BooksRow = {
  ledger_start_on: string | null
  opening_sent_at: string | Date | null
  started_at: string | Date | null
  locked_through: string | null
  catch_up_finished_at: string | Date | null
  catch_up_stopped_at: string | Date | null
}

/** The books row FOR UPDATE (null with none: the ledger was never opened for the company). */
export async function booksForUpdate(tx: DbOrTx, organizationId: string, entityId: string) {
  const result = await tx.execute<BooksRow>(sql`
    select ledger_start_on::text, opening_sent_at, started_at, locked_through::text,
      catch_up_finished_at, catch_up_stopped_at
    from books_settings where organization_id = ${organizationId} and entity_id = ${entityId}
    for update`)
  return result.rows[0] ?? null
}

/** Why the books can't take a lock at all now: not started, sent, still posting or stopped. */
export function notReadyError(company: string, b: BooksRow | null) {
  if (!b?.started_at) {
    return b?.opening_sent_at
      ? conflict('books_not_started', lockOpeningsSentMessage(company))
      : conflict('books_not_started', lockNotStartedMessage(company))
  }
  const first = b.ledger_start_on ? addDays(b.ledger_start_on, 1) : ''
  if (b.catch_up_stopped_at) {
    return conflict('catch_up_stopped', lockCatchUpStoppedMessage(company, first))
  }
  if (!b.catch_up_finished_at) return conflict('catching_up', lockCatchingUpMessage(company, first))
  return null
}

/** The company, refusing an archived one in words (its books stay readable, nothing moves). */
export async function liveCompany(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  entityId: string,
): Promise<Company> {
  const company = await companyInScopeForRead(tx, ctx, entityId)
  if (company.archived) throw conflict('entity_archived', lockArchivedMessage(company.name))
  return { id: company.id, name: company.name }
}

/** The checklist a lock through `through` would see, in its own consistent read. */
function checklistFor(ctx: LockCtx, company: Company, through: string) {
  return consistentRead(ctx.db, (tx) => checksFor(tx, ctx, company, through))
}

/**
 * The person must have seen what's open now: more open than they saw, an open item they didn't
 * see, or an open amount that moved since sends them back to the list. That comes before the
 * reason, so a company that gained an open item says the list changed, not "Say why…" (Lock
 * many sends no reason for a company it saw with nothing open). Then open items need a reason.
 */
function assertSeen(run: ChecklistRun, input: LockInput) {
  if (run.open > input.seenOpen) {
    throw conflict('checklist_changed', checklistChangedMessage(run.open, input.seenOpen))
  }
  const seen = new Map((input.seenItems ?? []).map((i) => [i.key, i.amount]))
  const moved = run.items.some(
    (i) => i.state !== 'done' && (!seen.has(i.key) || seen.get(i.key) !== i.amount),
  )
  if (moved) throw conflict('checklist_changed', checklistItemsChangedMessage)
  if (run.open > 0 && !input.reason?.trim()) {
    throw badRequest('reason_required', lockReasonRequiredMessage(run.open))
  }
}

/** Step 5's checks, in the plan's order, under the books row's lock. */
async function assertLockable(
  tx: DbOrTx,
  ctx: LockCtx,
  company: Company,
  b: BooksRow | null,
  input: LockInput,
  today: string,
) {
  const notReady = notReadyError(company.name, b)
  if (notReady || !b) throw notReady
  const locked = b.locked_through
  if (locked !== null && locked >= input.through) {
    throw conflict('already_locked', alreadyLockedMessage(input.through, company.name))
  }
  if (locked !== input.seenLockedThrough) {
    throw conflict('lock_changed', lockChangedMessage(company.name))
  }
  if (!b.ledger_start_on || input.through <= b.ledger_start_on) {
    throw conflict('before_books', beforeBooksMessage(company.name, b.ledger_start_on ?? ''))
  }
  if (input.through >= monthStartOf(today)) {
    throw conflict('month_not_ended', monthNotEndedMessage(input.through))
  }
  const waiting = await pendingReopen(tx, ctx.organizationId, company.id)
  if (waiting) throw conflict('reopen_waiting', reopenWaitingMessage(waiting.from))
  return { previous: locked, start: b.ledger_start_on }
}

/**
 * The write (steps 4–6) for one company, in the caller's transaction: lock many runs it once per
 * company, each in its own. Returns the span locked.
 */
export async function lockInTx(
  tx: DbOrTx,
  ctx: LockCtx,
  company: Company,
  input: LockInput,
  run: ChecklistRun,
  today: string,
): Promise<MonthSpan> {
  await holdBooks(tx, ctx.organizationId, company.id)
  const b = await booksForUpdate(tx, ctx.organizationId, company.id)
  const { previous, start } = await assertLockable(tx, ctx, company, b, input, today)
  const span = spanOf(previous, start, input.through)
  const reason = input.reason?.trim() || null
  const [event] = await tx
    .insert(periodLocks)
    .values({
      organizationId: ctx.organizationId,
      entityId: company.id,
      kind: 'locked',
      spanFrom: span.from,
      spanTo: span.through,
      previousThrough: previous,
      through: input.through,
      reason,
      openCount: run.open,
      checklist: seenOf(run),
      byUserId: ctx.user.id,
    })
    .returning({ id: periodLocks.id })
  if (!event) throw new Error('lock: the event was not written')
  await tx.execute(sql`update books_settings set locked_through = ${input.through},
      updated_at = now()
    where organization_id = ${ctx.organizationId} and entity_id = ${company.id}`)
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'finance.period.locked',
    actor: actorOf(ctx),
    target: { type: 'entity', id: company.id, label: company.name },
    before: { lockedThrough: previous },
    after: { lockedThrough: input.through },
    metadata: {
      entityId: company.id,
      span: span.label,
      from: span.from,
      through: span.through,
      openCount: run.open,
      reason,
      periodLockId: event.id,
    },
  })
  return span
}

/**
 * One company's lock, steps 1–6: its checklist in its own read, then its own write transaction.
 * Lock many calls it once per company, so one company's refusal or wait never holds the others.
 */
export async function lockOne(
  ctx: LockCtx,
  input: LockInput,
  today: string,
  o: { reasonOnlyIfOpen?: boolean } = {},
) {
  const seen = await liveCompany(ctx.db, ctx, input.entityId)
  const checked = await checklistFor(ctx, seen, input.through)
  // Already locked wins over the list: nothing would change, so there is nothing to check.
  if (checked.kind === 'ready' && checked.locked !== null && checked.locked >= input.through) {
    throw conflict('already_locked', alreadyLockedMessage(input.through, seen.name))
  }
  // Not started or before the books: the write's checks refuse it in words, under the lock.
  const run = checked.kind === 'ready' ? checked.run : { items: [], done: 0, open: 0, total: 0 }
  if (checked.kind === 'ready') assertSeen(run, input)
  // Lock many shares one reason across companies: kept only where something was open (owner Q7).
  const kept = o.reasonOnlyIfOpen && run.open === 0 ? { ...input, reason: undefined } : input
  const span = await ctx.db.transaction(async (tx) => {
    const company = await liveCompany(tx, ctx, input.entityId)
    return lockInTx(tx, ctx, company, kept, run, today)
  })
  return { span, company: seen }
}

/** `close.lock`: locks the company through `input.through`. */
export async function lockCompany(
  ctx: LockCtx,
  input: LockInput,
  today: string = lagosTodayIso(),
): Promise<LockResult> {
  if (!isMonthEnd(input.through)) throw badRequest('not_month_end', NOT_MONTH_END_MESSAGE)
  const { span } = await lockOne(ctx, input, today)
  const company = await companyInScopeForRead(ctx.db, ctx, input.entityId)
  return {
    company: await companyLockFor(ctx.db, ctx, company, today),
    notice: lockedNotice(span, company.name),
  }
}
