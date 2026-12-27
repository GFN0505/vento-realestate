import {
  type BooksStatus,
  type CompanyLock,
  firstLockableOn,
  hasPermission,
  type LockBlock,
  lagosTodayIso,
  lockableThrough,
  reopenableFrom,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { companyInScopeForRead } from '../openings/round'
import { booksStatus } from '../views/status'
import { lockHistory } from './history'

// A company's month lock as the Month locking page reads it (Finance slice 6 plan §5 "Status"):
// its books status, the month-ends it can lock through today (Lagos), what it can reopen, a
// pending reopen, and its history. Display only: lock and reopen check everything again under
// the books row's lock.

export const REOPEN_ACTION = 'finance.period.reopen' as const
/** A reopen's subject: one pending request per company's books. */
export const BOOKS_SUBJECT = 'books'

export type ReopenWaiting = { requestId: string; from: string; by: string }

/** The company's waiting reopen, if any (unexpired). */
export async function pendingReopen(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
): Promise<ReopenWaiting | null> {
  const result = await tx.execute<{ id: string; from: string | null; maker_name: string }>(sql`
    select id, payload->>'from' as from, maker_name from approval_requests
    where organization_id = ${organizationId} and action_key = ${REOPEN_ACTION}
      and subject_type = ${BOOKS_SUBJECT} and subject_id = ${entityId}
      and status = 'pending' and expires_at > now()
    limit 1
  `)
  const row = result.rows[0]
  return row ? { requestId: row.id, from: row.from ?? '', by: row.maker_name } : null
}

/** Why the company can't lock now, or null (first reason wins, in the month card's order). */
export function blockOf(
  status: BooksStatus,
  archived: boolean,
  waiting: ReopenWaiting | null,
  lockable: readonly string[],
): LockBlock | null {
  if (archived) return 'archived'
  if (status.state === 'not_started') return 'not_started'
  if (status.state === 'sent') return 'sent'
  if (status.state === 'posting') return 'posting'
  if (status.state === 'stopped') return 'stopped'
  if (waiting) return 'reopen_waiting'
  if (lockable.length === 0) return 'nothing_ended'
  return null
}

type StatusCtx = Pick<ServiceContext, 'organizationId' | 'member'>

/** The company's lock without its history (the overview's rows), for a company in scope. */
export async function companyLockBase(
  tx: DbOrTx,
  ctx: StatusCtx,
  company: { id: string; name: string; archived: boolean },
  today: string,
): Promise<Omit<CompanyLock, 'history'>> {
  const status = await booksStatus(tx, ctx.organizationId, company)
  const started = status.state !== 'not_started' && status.state !== 'sent'
  const start = status.ledgerStartOn
  const locked = status.lockedThrough
  const waiting = await pendingReopen(tx, ctx.organizationId, company.id)
  const lockable = started ? lockableThrough(today, start, locked) : []
  const blocked = blockOf(status, company.archived, waiting, lockable)
  const edit = hasPermission(ctx.member.permissions, 'accounting', 'edit') && !company.archived
  return {
    entityId: company.id,
    companyName: company.name,
    state: status.state,
    ledgerStartOn: start,
    lockedThrough: locked,
    lockable,
    blocked,
    firstLockableOn: started ? firstLockableOn(start, locked) : null,
    reopenable: started ? reopenableFrom(start, locked) : [],
    reopenWaiting: waiting,
    canLock: edit && blocked === null,
    canReopen: edit && started && locked !== null && waiting === null,
  }
}

/** The company's lock, for a company already in the viewer's scope. */
export async function companyLockFor(
  tx: DbOrTx,
  ctx: StatusCtx,
  company: { id: string; name: string; archived: boolean },
  today: string,
): Promise<CompanyLock> {
  const base = await companyLockBase(tx, ctx, company, today)
  return { ...base, history: await lockHistory(tx, ctx.organizationId, company.id) }
}

/** `close.company`: NOT_FOUND for a company outside the organization or the viewer's scope. */
export async function closeCompany(
  ctx: ServiceContext,
  input: { entityId: string },
  today: string = lagosTodayIso(),
): Promise<CompanyLock> {
  const company = await companyInScopeForRead(ctx.db, ctx, input.entityId)
  return companyLockFor(ctx.db, ctx, company, today)
}
