import {
  type ApprovalChange,
  dueDateText,
  lockedByText,
  monthsText,
  reopenActionLabel,
  reopenTarget,
  reopenTitle,
  sinceThenText,
  spanLabel,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { ApprovalPlugin } from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import { notFound } from '@/lib/errors'
import { companyInScopeForRead } from '../openings/round'
import { lateDeliveries } from './late'
import { executeReopen, type ReopenPayload, reopenPayload } from './reopen-execute'
import { BOOKS_SUBJECT, REOPEN_ACTION } from './status'

// `finance.period.reopen` (Finance slice 6 plan §5 "The plug-in", §6): Owner by default, refused
// with no rule, a sole owner may approve their own. The subject is the company's books, so one
// reopen waits per company. What approvers see is worked out once at request time; reopen.ts
// raises the request; `execute` (reopen-execute.ts) moves the lock back. *Since then* names the
// deliveries received in the months that posted after them (late.ts): reopening doesn't move them.

/**
 * Each lock in force in the months reopened: "Locked 4 Nov 2026 by Aisha Bello · 2 open items"
 * (the Lagos day it was made).
 */
async function locksIn(tx: DbOrTx, organizationId: string, p: ReopenPayload) {
  const result = await tx.execute<{
    span_from: string
    span_to: string
    at: string
    by_name: string
    open_count: number
  }>(sql`
    select p.span_from::text, p.span_to::text, (p.created_at at time zone 'Africa/Lagos')::date::text as at,
      u.name as by_name, p.open_count
    from period_locks p join users u on u.id = p.by_user_id
    where p.organization_id = ${organizationId} and p.entity_id = ${p.entityId}
      and p.kind = 'locked' and p.span_to >= ${p.from} and p.span_from <= ${p.lockedThrough}
      -- Only the lock in force: one a later reopen undid (it reopened from on or before the
      -- lock's last day) was replaced by the lock after it.
      and not exists (select 1 from period_locks r
        where r.organization_id = p.organization_id and r.entity_id = p.entity_id
          and r.kind = 'reopened' and r.span_from <= p.span_to
          and (r.created_at, r.id) > (p.created_at, p.id))
    order by p.created_at, p.id
    limit 24`)
  return result.rows
}

/**
 * Deliveries received in the reopened months that posted after their own month (each month of the
 * range, not only after its end): they stay where they posted. Named by the months received.
 */
async function sinceThen(tx: DbOrTx, organizationId: string, p: ReopenPayload) {
  const late = await lateDeliveries(
    tx,
    organizationId,
    p.entityId,
    { from: p.from, through: p.lockedThrough },
    { byMonth: true },
  )
  if (late.count === 0 || !late.received) return []
  const after = sinceThenText(
    late.received,
    late.count,
    late.rows.map((r) => r.postedOn),
  )
  return [{ field: 'Since then', before: null, after }]
}

export const reopenPlugin: ApprovalPlugin<ReopenPayload> = {
  key: REOPEN_ACTION,
  ownStaleNote: true,
  permission: { module: 'accounting', action: 'edit' },
  payload: reopenPayload,
  subject: (p) => ({ type: BOOKS_SUBJECT, id: p.entityId }),
  async describe(tx, ctx, p) {
    const company = await companyInScopeForRead(tx, ctx, p.entityId)
    const span = { from: p.from, through: p.lockedThrough }
    const start = await tx.execute<{ start: string | null }>(sql`
      select ledger_start_on::text as start from books_settings
      where organization_id = ${ctx.organizationId} and entity_id = ${p.entityId}`)
    const after = reopenTarget(p.from, start.rows[0]?.start ?? null)
    const changes: ApprovalChange[] = [
      {
        field: 'Locked through',
        before: dueDateText(p.lockedThrough),
        after: after ? dueDateText(after) : 'Nothing locked',
      },
      { field: 'Months reopened', before: null, after: monthsText(span) },
      ...(await locksIn(tx, ctx.organizationId, p)).map((l) => ({
        field: spanLabel({ from: l.span_from, through: l.span_to }),
        before: null,
        after: lockedByText(l.at, l.by_name, l.open_count),
      })),
      ...(await sinceThen(tx, ctx.organizationId, p)),
      { field: 'Reason', before: null, after: p.reason },
    ]
    return {
      entityId: company.id,
      summary: {
        title: reopenTitle(span, company.name),
        recordLabel: company.name,
        recordLink: `/finance/accounting/month-locking?entity=${company.id}`,
        amount: null,
        changes,
        actionLabel: reopenActionLabel(p.from),
      },
    }
  },
  // Beyond the engine's own: the maker never approves (a sole owner's case is the engine's).
  excluded: async () => [],
  execute: (tx, ctx, p, meta) => executeReopen(tx, ctx, p, meta),
  async appliesTo(tx, ctx, subject) {
    if (subject.type !== BOOKS_SUBJECT) return { applies: false, entityId: null }
    const company = await companyInScopeForRead(tx, ctx, subject.id).catch(() => null)
    if (!company) throw notFound()
    return { applies: true, entityId: company.id }
  },
}
