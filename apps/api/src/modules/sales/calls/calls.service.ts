import {
  lagosTodayIso,
  type logCallInput,
  PROMISE_DATE_MESSAGE,
  promiseDateFits,
  type SalesCall,
  type SubscriptionStatus,
  subscriptionRef,
} from '@vento/shared'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { salesCalls } from '@/db/schema'
import { badRequest, conflict, isGuardViolation } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { lockSubscription, subscriptionTarget } from '../subscription-access'

// Log call (Sales slice 7 plan §5): one transaction under the subscription's lock (so an ending
// at the same moment is seen, decision 0042's lock order), the 0079 guard checking again. The
// audit holds the outcome and the promised date, never the note: it can hold anything the buyer
// said, and the trail is kept for good.

/** Only offered and active sales are chased; the others have ended or are paid in full. */
export function assertCallable(s: { status: SubscriptionStatus; number: number }): void {
  if (s.status === 'offered' || s.status === 'active') return
  const ref = subscriptionRef(s.number)
  if (s.status === 'completed') {
    throw conflict('sale_not_live', `${ref} is paid in full, so there's nothing to chase.`)
  }
  throw conflict('sale_ended', `${ref} has ended, so calls can't be logged on it.`)
}

export async function logCall(
  ctx: ServiceContext,
  input: z.output<typeof logCallInput>,
  today: string = lagosTodayIso(),
): Promise<SalesCall> {
  // The schema checked the window when the request was parsed; check again on the server's
  // day, as midnight in Lagos may have passed since.
  if (input.promiseOn && !promiseDateFits(input.promiseOn, today)) {
    throw badRequest('promise_date', `${PROMISE_DATE_MESSAGE}.`)
  }
  try {
    return await ctx.db.transaction(async (tx) => {
      const sub = await lockSubscription(tx, ctx, input.subscriptionId)
      assertCallable(sub)
      const [row] = await tx
        .insert(salesCalls)
        .values({
          organizationId: ctx.organizationId,
          entityId: sub.entityId,
          subscriptionId: sub.id,
          contactId: sub.contactId,
          outcome: input.outcome,
          note: input.note ?? null,
          promiseOn: input.promiseOn ?? null,
          loggedByUserId: ctx.user.id,
        })
        .returning()
      if (!row) throw new Error('call insert failed')
      await recordAudit(tx, {
        organizationId: ctx.organizationId,
        action: 'sales.call.logged',
        actor: actorOf(ctx),
        target: subscriptionTarget(sub),
        metadata: {
          outcome: row.outcome,
          ...(row.promiseOn && { promiseOn: row.promiseOn }),
          entityId: sub.entityId,
          projectId: sub.projectId,
        },
      })
      return {
        id: row.id,
        subscriptionId: row.subscriptionId,
        outcome: row.outcome,
        note: row.note,
        promiseOn: row.promiseOn,
        loggedBy: { id: ctx.user.id, name: ctx.user.name },
        createdAt: row.createdAt.toISOString(),
      }
    })
  } catch (error) {
    // The service checked first; only the database's own day differing (midnight) lands here.
    if (isGuardViolation(error, 'sales_calls_flow')) {
      throw badRequest('promise_date', `${PROMISE_DATE_MESSAGE}.`)
    }
    throw error
  }
}
