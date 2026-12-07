import { auditDateText, hasPermission, lagosTodayIso, type PriceListDetail } from '@vento/shared'
import { and, eq, ne } from 'drizzle-orm'
import { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { StaleError } from '@/approvals/errors'
import { approvalMetadata, type ExecuteMeta, type ExecuteResult } from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import { priceLists } from '@/db/schema'
import { recordAudit } from '@/modules/audit/audit.service'
import { priceListDetail } from './price-lists-read'
import { listTarget, lockPriceList, lockWritableProject, salesMetadata } from './sales-access'

// Approving a price list (plan §6): run by the engine as the maker, in the approving transaction
// (lock order: organization, request, project, list, as PO approvals), or at once when no rule
// applies. It re-checks the list as it was asked; a list approved after its date takes the
// approval day (question 3), unless another approved list already starts then. Else StaleError:
// the request expires.

export const priceListApprovePayload = z.object({
  priceListId: z.uuid(),
  projectId: z.uuid(),
  /** The list's version when sent: any edit since makes the request out of date. */
  version: z.number().int().min(1),
})
export type PriceListApprovePayload = z.infer<typeof priceListApprovePayload>

export type PriceListApplied = ExecuteResult & { list: PriceListDetail }

/** Another approved list of the project starting on `day`, if any. */
export async function approvedOn(
  tx: DbOrTx,
  organizationId: string,
  projectId: string,
  day: string,
  except: string | null,
): Promise<{ id: string; name: string } | null> {
  const [row] = await tx
    .select({ id: priceLists.id, name: priceLists.name })
    .from(priceLists)
    .where(
      and(
        eq(priceLists.organizationId, organizationId),
        eq(priceLists.projectId, projectId),
        eq(priceLists.status, 'approved'),
        eq(priceLists.effectiveFrom, day),
        except ? ne(priceLists.id, except) : undefined,
      ),
    )
  return row ?? null
}

/** "Phase 2 prices already start on 7 Dec 2026." */
export function dateTakenWords(name: string, day: string): string {
  return `${name} already start on ${auditDateText(day)}.`
}

export async function applyPriceListApproval(
  tx: DbOrTx,
  ctx: ServiceContext,
  input: PriceListApprovePayload,
  meta: ExecuteMeta,
  today: string = lagosTodayIso(),
): Promise<PriceListApplied> {
  if (!hasPermission(ctx.member.permissions, 'sales', 'edit')) {
    throw new StaleError('The maker can no longer change price lists')
  }
  const p = await lockWritableProject(tx, ctx, input.projectId)
  const l = await lockPriceList(tx, ctx, p.id, input.priceListId)
  if (l.status !== 'draft') throw new StaleError('The price list is no longer a draft')
  if (l.version !== input.version) throw new StaleError(`${l.name} changed after this was asked`)
  const effectiveFrom = l.effectiveFrom < today ? today : l.effectiveFrom
  // The unique index would refuse it too; refusing here expires the request instead of failing.
  const taken = await approvedOn(tx, ctx.organizationId, p.id, effectiveFrom, l.id)
  if (taken) throw new StaleError(dateTakenWords(taken.name, effectiveFrom))
  await tx
    .update(priceLists)
    .set({
      status: 'approved',
      approvalBasis: meta.approvalRequestId ? 'rule' : 'no_rule',
      approvalRequestId: meta.approvalRequestId,
      approvedAt: new Date(),
      effectiveFrom,
    })
    .where(and(eq(priceLists.organizationId, ctx.organizationId), eq(priceLists.id, l.id)))
  const moved = effectiveFrom !== l.effectiveFrom
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'sales.price_list.approved',
    actor: actorOf(ctx),
    target: listTarget(l, p),
    ...(moved && {
      before: { effectiveFrom: l.effectiveFrom },
      after: { effectiveFrom },
    }),
    metadata: {
      ...salesMetadata(p),
      priceListId: l.id,
      ...(meta.approvalRequestId === null && !meta.noApprover
        ? { noRule: true }
        : approvalMetadata(meta)),
    },
  })
  return {
    notice: `${l.name} approved`,
    emails: [],
    afterCommit: null,
    list: await priceListDetail({ ...ctx, db: tx }, l.id, today),
  }
}
