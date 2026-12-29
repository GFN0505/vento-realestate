import { type Bill, stepText } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { BILL_ACTION, BILL_TARGET } from './approvals-keys'

// A bill's approval requests as Bills and the bill page show them (plan §5 "released", §7): the
// waiting request's current step ("Finance or Owner"), and on a draft the last request that ended
// without approving it ("Rejected by Aisha Bello · “Wrong invoice date”"). One query for a page.

const uuidList = (ids: readonly string[]) =>
  sql.join(
    ids.map((v) => sql`${v}::uuid`),
    sql`, `,
  )

/** Each waiting request's current step in roles, by request id. */
export async function waitingSteps(
  tx: DbOrTx,
  organizationId: string,
  requestIds: readonly string[],
): Promise<Map<string, string>> {
  if (requestIds.length === 0) return new Map()
  const result = await tx.execute<{ id: string; roles: string[] }>(sql`
    select r.id,
      coalesce(array_agg(ro.name order by ro.name) filter (where ro.name is not null), '{}')
        as roles
    from approval_requests r
    left join approval_request_step_roles sr on sr.organization_id = r.organization_id
      and sr.request_id = r.id and sr.position = r.current_step
    left join roles ro on ro.organization_id = sr.organization_id and ro.id = sr.role_id
    where r.organization_id = ${organizationId} and r.id in (${uuidList(requestIds)})
      and r.status = 'pending'
    group by r.id
  `)
  return new Map(result.rows.map((r) => [r.id, stepText(r.roles)]))
}

type Ended = {
  status: string
  ended_reason: string | null
  maker_name: string
  rejected_by: string | null
  comment: string | null
  note: string | null
}

/**
 * The bill's last request that ended without approving it, while the bill is a draft again: who
 * sent it back and why. Null for a bill that was never sent, or whose last request was approved.
 * A request cancelled because the bill itself was voided never reaches here (the bill is void).
 */
export async function cameBackOf(
  tx: DbOrTx,
  organizationId: string,
  billId: string,
): Promise<Bill['cameBack']> {
  const result = await tx.execute<Ended>(sql`
    select q.status::text as status, q.ended_reason::text as ended_reason, q.maker_name,
      rej.member_name as rejected_by, rej.comment,
      (select a.metadata->>'note' from audit_events a
        where a.organization_id = q.organization_id and a.target_type = ${BILL_TARGET}
          and a.target_id = q.subject_id and a.action = 'approval.expired'
          and a.metadata->>'approvalRequestId' = q.id::text
        order by a.created_at desc limit 1) as note
    from approval_requests q
    left join lateral (
      select x.member_name, x.comment from approval_decisions x
      where x.organization_id = q.organization_id and x.request_id = q.id
        and x.decision = 'reject'
      order by x.created_at desc limit 1
    ) rej on true
    where q.organization_id = ${organizationId} and q.action_key = ${BILL_ACTION}
      and q.subject_type = ${BILL_TARGET} and q.subject_id = ${billId}
    order by q.created_at desc, q.id desc
    limit 1
  `)
  const r = result.rows[0]
  if (!r) return null
  if (r.status === 'rejected') return { kind: 'rejected', by: r.rejected_by, note: r.comment }
  if (r.status === 'cancelled') return { kind: 'cancelled', by: r.maker_name, note: null }
  if (r.status === 'expired') {
    return r.ended_reason === 'stale'
      ? { kind: 'stale', by: null, note: r.note }
      : { kind: 'expired', by: null, note: null }
  }
  return null
}
