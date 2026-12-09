import { and, count, eq, gt, isNotNull, or, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { reservations } from '@/db/schema'
import { conflict } from '@/lib/errors'
import { salesRules } from './sales-settings.service'

// Owner decision B (9 Dec 2026): one agent can't sit on more than the organization's hold limit
// (default 10) at once, approval holds included, so a few people can't block a launch.

/**
 * Refuses a new hold by `ctx.user` at the limit. Takes a per-person transaction lock first, so
 * two holds by the same agent at once are counted one after the other. Called after the unit's
 * lock (it's always the last lock taken, so it can't close a cycle).
 */
export async function assertUnderHoldLimit(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'user'>,
  now: Date,
): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`sales.holds:${ctx.organizationId}:${ctx.user.id}`}, 0))`,
  )
  const { holdLimit } = await salesRules(tx, ctx.organizationId)
  const [row] = await tx
    .select({ n: count() })
    .from(reservations)
    .where(
      and(
        eq(reservations.organizationId, ctx.organizationId),
        eq(reservations.createdByUserId, ctx.user.id),
        eq(reservations.status, 'active'),
        // An ended hold the sweep hasn't reached yet doesn't count; an approval hold always does.
        or(gt(reservations.heldUntil, now), isNotNull(reservations.approvalRequestId)),
      ),
    )
  if ((row?.n ?? 0) >= holdLimit) {
    throw conflict(
      'hold_limit',
      `You already have ${holdLimit} units on hold, the most allowed. Release one or turn one into a sale first.`,
    )
  }
}
