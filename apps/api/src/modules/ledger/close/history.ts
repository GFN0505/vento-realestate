import { type LockEvent, type SeenCheck, spanLabel } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'

// A company's lock history (decision 0075): its last 24 locks and reopens, newest first, with who
// did each by name and, for a reopen, who approved it (in step order). Read from `period_locks`,
// which the database keeps complete (every move of the lock date has its row).

export const HISTORY_LIMIT = 24

type Row = {
  id: string
  kind: 'locked' | 'reopened'
  span_from: string
  span_to: string
  through: string | null
  by_name: string
  created_at: string | Date
  reason: string | null
  open_count: number
  checklist: SeenCheck[]
  approved_by: string | null
  no_approver: boolean
}

export async function lockHistory(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
): Promise<LockEvent[]> {
  const result = await tx.execute<Row>(sql`
    select p.id, p.kind::text as kind, p.span_from::text, p.span_to::text, p.through::text,
      u.name as by_name, p.created_at, p.reason, p.open_count, p.checklist, p.no_approver,
      (select string_agg(d.member_name, ', ' order by d.position) from approval_decisions d
        where d.organization_id = p.organization_id and d.request_id = p.approval_request_id
          and d.decision = 'approve') as approved_by
    from period_locks p
    join users u on u.id = p.by_user_id
    where p.organization_id = ${organizationId} and p.entity_id = ${entityId}
    order by p.created_at desc, p.id desc
    limit ${HISTORY_LIMIT}
  `)
  return result.rows.map((r) => {
    const span = { from: r.span_from, through: r.span_to }
    return {
      id: r.id,
      kind: r.kind,
      span: { ...span, label: spanLabel(span) },
      through: r.through,
      by: r.by_name,
      at: new Date(r.created_at).toISOString(),
      reason: r.reason,
      openCount: r.open_count,
      seen: r.checklist,
      approvedBy: r.approved_by,
      noApprover: r.no_approver,
    }
  })
}
