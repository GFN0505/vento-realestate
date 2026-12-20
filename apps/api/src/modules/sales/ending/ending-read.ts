import type { EndKind, PendingEnd, SubscriptionEnding } from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { pendingApprovals } from '@/approvals/pending'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import { approvalRequests, subscriptionEndings, users } from '@/db/schema'
import { SUBSCRIPTION_TARGET } from '../subscription-access'
import { END_ACTION } from './blockers'

// The subscription page's ending state (Sales slice 7 plan §5): how and why it ended, or the
// ending waiting for approval ("Default waiting for approval by Finance"). The caller has already
// checked the sale is in the viewer's scope.

export type EndingState = { ending: SubscriptionEnding | null; pendingEnd: PendingEnd | null }

async function endingOf(db: DbOrTx, organizationId: string, id: string) {
  const [row] = await db
    .select({ e: subscriptionEndings, byName: users.name })
    .from(subscriptionEndings)
    .innerJoin(users, eq(users.id, subscriptionEndings.requestedByUserId))
    .where(
      and(
        eq(subscriptionEndings.organizationId, organizationId),
        eq(subscriptionEndings.subscriptionId, id),
      ),
    )
  if (!row) return null
  const { e } = row
  return {
    kind: e.kind,
    reason: e.reason,
    note: e.note,
    endedOn: e.endedOn,
    endedAt: e.createdAt.toISOString(),
    byName: row.byName,
    approvers: [...(e.approvedBy ?? [])].sort((a, b) => a.position - b.position).map((a) => a.name),
  }
}

async function pendingOf(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  id: string,
): Promise<PendingEnd | null> {
  const waiting = (await pendingApprovals(db, ctx, END_ACTION, SUBSCRIPTION_TARGET, [id])).get(id)
  if (!waiting) return null
  const [req] = await db
    .select({ payload: approvalRequests.payload })
    .from(approvalRequests)
    .where(
      and(
        eq(approvalRequests.organizationId, ctx.organizationId),
        inArray(approvalRequests.id, [waiting.requestId]),
      ),
    )
  const kind = (req?.payload as { kind?: EndKind } | undefined)?.kind ?? 'cancelled'
  return {
    requestId: waiting.requestId,
    kind,
    waitingFor: waiting.waitingFor,
    isOwn: waiting.isOwn,
    requestedAt: waiting.requestedAt,
  }
}

export async function endingState(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  id: string,
): Promise<EndingState> {
  const [ending, pendingEnd] = await runQueries(db, [
    () => endingOf(db, ctx.organizationId, id),
    () => pendingOf(db, ctx, id),
  ])
  return { ending, pendingEnd: ending ? null : pendingEnd }
}
