import { auditDateText, hasPermission, lagosTodayIso, type PriceListDetail } from '@vento/shared'
import { and, asc, eq, gt, lte, ne } from 'drizzle-orm'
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
): Promise<{ id: string; name: string; effectiveFrom: string } | null> {
  const [row] = await tx
    .select({ id: priceLists.id, name: priceLists.name, effectiveFrom: priceLists.effectiveFrom })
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

/** An approved list of the project starting after `from` and on or before `to`, if any. */
async function approvedBetween(
  tx: DbOrTx,
  organizationId: string,
  projectId: string,
  from: string,
  to: string,
): Promise<{ id: string; name: string; effectiveFrom: string } | null> {
  if (from >= to) return null
  const [row] = await tx
    .select({ id: priceLists.id, name: priceLists.name, effectiveFrom: priceLists.effectiveFrom })
    .from(priceLists)
    .where(
      and(
        eq(priceLists.organizationId, organizationId),
        eq(priceLists.projectId, projectId),
        eq(priceLists.status, 'approved'),
        gt(priceLists.effectiveFrom, from),
        lte(priceLists.effectiveFrom, to),
      ),
    )
    .orderBy(asc(priceLists.effectiveFrom))
    .limit(1)
  return row ?? null
}

/**
 * "Phase 2 prices already start on 7 Dec 2026."; a singular name reads "Launch list already
 * starts on …" (a name ending in a plural word, like "prices", takes "start").
 */
export function dateTakenWords(name: string, day: string): string {
  const plural = /[^s]s$/i.test(name.trim())
  return `${name} already ${plural ? 'start' : 'starts'} on ${auditDateText(day)}.`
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
  // The unique index would refuse a taken day; and a late list moved to today mustn't jump over
  // a list approved meanwhile for a day in between (it would supersede it unseen). Either way the
  // request expires, with the reason as its note.
  const taken =
    (await approvedOn(tx, ctx.organizationId, p.id, effectiveFrom, l.id)) ??
    (await approvedBetween(tx, ctx.organizationId, p.id, l.effectiveFrom, effectiveFrom))
  if (taken) {
    const words = dateTakenWords(taken.name, taken.effectiveFrom)
    throw new StaleError(words, { note: words })
  }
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
