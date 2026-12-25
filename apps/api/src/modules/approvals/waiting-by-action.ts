import { APPROVAL_ACTIONS, isApprovalActionKey } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { availableActionsSql } from '@/approvals/availability'
import { CAN_DECIDE, OPEN_REQUEST } from '@/approvals/eligibility'
import type { DbOrTx } from '@/db/client'

// A read seam for Ask (plan ask-brick-1 §7): the top bar's *waiting for me* count split by
// action. The same rule as `countWaiting` (open requests whose current step the viewer can
// decide now, for actions available to the organization), grouped, so the counts add up to it
// (parity test beside it). Unlike `listApprovals` it never expires requests on read (a write)
// and never reads who made a request or why.

export type WaitingByAction = { actionKey: string; label: string; count: number }

export async function countWaitingByAction(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member' | 'features'>,
): Promise<WaitingByAction[]> {
  const result = await db.execute<{ action_key: string; n: number }>(sql`
    select r.action_key, count(*)::int as n from approval_requests r
    join members m on m.id = ${ctx.member.id} and m.organization_id = r.organization_id
    where r.organization_id = ${ctx.organizationId} and ${OPEN_REQUEST} and ${CAN_DECIDE}${availableActionsSql(ctx.features)}
    group by r.action_key
    order by n desc, r.action_key`)
  return result.rows.map((r) => ({
    actionKey: r.action_key,
    label: isApprovalActionKey(r.action_key) ? APPROVAL_ACTIONS[r.action_key].label : 'Other',
    count: r.n,
  }))
}
