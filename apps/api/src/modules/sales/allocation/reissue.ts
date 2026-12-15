import {
  ALLOCATION_LETTER_VERSIONS_MAX,
  type AllocateOutput,
  type reissueAllocationInput,
} from '@vento/shared'
import { and, eq, max, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { salesDocuments, subscriptions, unitAllocations } from '@/db/schema'
import type { Mailer } from '@/email/mailer'
import { conflict } from '@/lib/errors'
import { subscriptionMoney } from '@/modules/payments/seam'
import { deliverLetter } from '../letter-delivery'
import { LETTER_KINDS } from '../letter-kinds'
import { issueLetter } from '../letters'
import { salesRules } from '../sales-settings.service'
import { seamCtxOf } from '../subscription-access'
import { type At, nowAt } from '../subscription-create'
import { getSubscription } from '../subscriptions-read'
import { emailedOf, lockForAllocation, staleConflict } from './allocate'
import { allocationSnapshot } from './allocation-snapshot'
import {
  allocationConflict,
  allocationFactsOf,
  currentAllocationWhere,
  reissueRefusal,
} from './ready'

// Reissue allocation letter (slice 6 plan §5, question 6): the same locks as allocate; a new
// snapshot (today's money, the current branding and terms) stored as the next version under the
// same AL number, superseding the last. The allocation row is unchanged: it keeps its date and %.

export async function reissueAllocation(
  ctx: ServiceContext,
  input: z.output<typeof reissueAllocationInput>,
  deps: { mailer: Mailer },
  at: At = nowAt(),
): Promise<AllocateOutput> {
  const issued = await ctx.db.transaction(async (tx) => {
    const { sub, kyc } = await lockForAllocation(tx, ctx, input.id)
    if (sub.version !== input.expectedVersion) throw staleConflict()
    const [current] = await tx
      .select({ source: unitAllocations.source, letterId: unitAllocations.letterDocumentId })
      .from(unitAllocations)
      .where(currentAllocationWhere(ctx.organizationId, sub.id))
    if (!current) {
      throw conflict(
        'not_allocated',
        'This sale has no allocation, so there is no letter to reissue.',
      )
    }
    if (current.source === 'import' || !current.letterId) {
      throw conflict(
        'import_allocation',
        "This allocation was recorded from your sales register, so there's no letter to reissue.",
      )
    }
    const [last] = await tx
      .select({
        number: max(salesDocuments.number),
        version: max(salesDocuments.version),
        // A void version means the sale ended: nothing is reissued after that.
        void: sql<boolean>`bool_or(${salesDocuments.status} = 'void')`,
      })
      .from(salesDocuments)
      .where(
        and(
          eq(salesDocuments.organizationId, ctx.organizationId),
          eq(salesDocuments.subscriptionId, sub.id),
          eq(salesDocuments.kind, 'allocation_letter'),
        ),
      )
    if (!last?.number || !last.version) throw new Error('reissue: the allocation has no letter')
    if (last.void) throw conflict('letter_void', LETTER_KINDS.allocation_letter.voidRefusal)
    if (last.version >= ALLOCATION_LETTER_VERSIONS_MAX) {
      throw conflict(
        'too_many_versions',
        `This allocation letter has ${ALLOCATION_LETTER_VERSIONS_MAX} versions, the most it can have, so it can't be reissued again.`,
      )
    }
    const money = (await subscriptionMoney(tx, ctx.organizationId, [sub], at.today)).get(sub.id)
    if (!money) throw new Error('reissue: no money read for the locked subscription')
    const { allocationThresholdPercent: threshold } = await salesRules(tx, ctx.organizationId)
    const facts = await allocationFactsOf(tx, ctx, sub, money, threshold, at.today, { kyc })
    const refusal = reissueRefusal(facts)
    if (refusal) throw allocationConflict(refusal)
    const next = { number: last.number, version: last.version + 1 }
    const snapshot = await allocationSnapshot(
      tx,
      ctx.organizationId,
      sub,
      { ...next, issuedOn: at.today, issuedByName: ctx.user.name },
      money,
    )
    const letter = await issueLetter(
      tx,
      { ...seamCtxOf(ctx), userId: ctx.user.id },
      sub,
      'allocation_letter',
      snapshot,
      next,
      { reason: input.reason },
    )
    await tx
      .update(subscriptions)
      .set({ version: sql`${subscriptions.version} + 1`, updatedAt: sql`now()` })
      .where(
        and(eq(subscriptions.organizationId, ctx.organizationId), eq(subscriptions.id, sub.id)),
      )
    return { id: letter.id, version: next.version }
  })
  const delivery = await deliverLetter(ctx, deps.mailer, 'allocation_letter', {
    letterId: issued.id,
    emailLetter: input.emailLetter,
  })
  return {
    subscription: await getSubscription(ctx, input.id, at.today),
    letter: {
      id: issued.id,
      number: delivery.number,
      version: issued.version,
      emailed: emailedOf(delivery),
    },
  }
}
