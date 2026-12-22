import type { EndKind } from '@vento/shared'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { unitAllocations } from '@/db/schema'
import { recordAudit } from '@/modules/audit/audit.service'
import type { SeamCtx } from '@/modules/payments/seam'
import { subscriptionTarget } from '../subscription-access'

// Ending a sale ends its current allocation (decision 0049, 0077's rule): `ended_reason` is the
// sale's new status, set once, after the sale has moved, in the same transaction. The unit then
// leaves `allocated` (the caller frees it), and its AL letter is voided with the sale's letters.

export async function endAllocation(
  tx: DbOrTx,
  ctx: SeamCtx,
  sale: { id: string; number: number; entityId: string; projectId: string; unitId: string },
  kind: EndKind,
): Promise<boolean> {
  const ended = await tx
    .update(unitAllocations)
    .set({ endedAt: sql`now()`, endedReason: kind, updatedAt: sql`now()` })
    .where(
      and(
        eq(unitAllocations.organizationId, ctx.organizationId),
        eq(unitAllocations.subscriptionId, sale.id),
        isNull(unitAllocations.endedAt),
      ),
    )
    .returning({ id: unitAllocations.id })
  for (const a of ended) {
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.allocation.ended',
      actor: ctx.actor,
      target: subscriptionTarget(sale),
      metadata: {
        allocationId: a.id,
        reason: kind,
        unitId: sale.unitId,
        entityId: sale.entityId,
        projectId: sale.projectId,
      },
    })
  }
  return ended.length > 0
}
