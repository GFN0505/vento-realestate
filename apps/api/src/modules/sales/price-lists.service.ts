import {
  type createPriceListInput,
  lagosTodayIso,
  type PriceListDetail,
  type PriceListSendOutput,
  type sendPriceListInput,
  type updatePriceListInput,
} from '@vento/shared'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { pendingRequestId, requestOrRun } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { priceListCharges, priceListPrices, priceLists, units, unitTypes } from '@/db/schema'
import type { EmailMessage } from '@/email/mailer'
import { badRequest, conflict, isUniqueViolation, notFound } from '@/lib/errors'
import { formatNaira } from '@/lib/format'
import { recordAudit } from '@/modules/audit/audit.service'
import type { ProjectRecord } from '@/modules/projects/project-access'
import { chargeWords, priceListApprovePlugin } from './price-list.approvals'
import { approvedOn, dateTakenWords } from './price-list-approve'
import { priceListDetail } from './price-lists-read'
import {
  assertFresh,
  listTarget,
  lockPriceList,
  lockWritableProject,
  PRICE_LIST_SUBJECT,
  type PriceListRecord,
  projectIdOf,
  salesMetadata,
} from './sales-access'

// Price lists (plan §2, decision 0040): one draft per project, edited whole, then sent through
// *Change a price list*. "Waiting" is the engine's pending request: edits are refused while it
// waits, and once approved nothing changes (prices_locked; the 0047 triggers back it up).

type Fields = Omit<z.output<typeof createPriceListInput>, 'projectId'>

export function pastDate() {
  return badRequest('past_date', 'Pick today or a later date.')
}

function pricesLocked() {
  return conflict('prices_locked', "Approved prices don't change. Schedule the next phase instead.")
}

function waitingConflict(name: string, requestId: string) {
  return conflict(
    'waiting_for_approval',
    `${name} is waiting for approval. Cancel the approval request to change it.`,
    { requestId },
  )
}

function draftExists(name: string) {
  return conflict('draft_exists', `${name} is already a draft for this project. Open it.`)
}

function pendingOf(tx: DbOrTx, ctx: ServiceContext, listId: string) {
  return pendingRequestId(tx, ctx.organizationId, 'sales.price_list.approve', {
    type: PRICE_LIST_SUBJECT,
    id: listId,
  })
}

/** CONFLICT `date_taken` when another approved list of the project starts on this date. */
async function assertDateFree(
  tx: DbOrTx,
  ctx: ServiceContext,
  projectId: string,
  day: string,
  except: string | null,
): Promise<void> {
  const taken = await approvedOn(tx, ctx.organizationId, projectId, day, except)
  if (taken) throw conflict('date_taken', `${dateTakenWords(taken.name, day)} Pick another date.`)
}

/** Types and units priced must be the project's (live units); else NOT_FOUND, as outside scope. */
async function assertOwnSubjects(
  tx: DbOrTx,
  ctx: ServiceContext,
  projectId: string,
  fields: Fields,
): Promise<void> {
  const typeIds = fields.prices.map((x) => x.typeId)
  const unitIds = fields.unitPrices.map((x) => x.unitId)
  if (typeIds.length > 0) {
    const rows = await tx
      .select({ id: unitTypes.id })
      .from(unitTypes)
      .where(
        and(
          eq(unitTypes.organizationId, ctx.organizationId),
          eq(unitTypes.projectId, projectId),
          inArray(unitTypes.id, typeIds),
        ),
      )
    if (rows.length !== typeIds.length) throw notFound()
  }
  if (unitIds.length > 0) {
    const rows = await tx
      .select({ id: units.id, number: units.number, archivedAt: units.archivedAt })
      .from(units)
      .where(
        and(
          eq(units.organizationId, ctx.organizationId),
          eq(units.projectId, projectId),
          inArray(units.id, unitIds),
        ),
      )
    if (rows.length !== unitIds.length) throw notFound()
    const archived = rows.find((u) => u.archivedAt !== null)
    if (archived) {
      throw conflict(
        'unit_archived_priced',
        `${archived.number} is archived. Remove its price, or restore it first.`,
      )
    }
  }
}

async function writeChildren(
  tx: DbOrTx,
  ctx: ServiceContext,
  projectId: string,
  listId: string,
  fields: Fields,
): Promise<void> {
  const prices = [
    ...fields.prices.map((x) => ({ unitTypeId: x.typeId, unitId: null, price: x.price })),
    ...fields.unitPrices.map((x) => ({ unitTypeId: null, unitId: x.unitId, price: x.price })),
  ]
  if (prices.length > 0) {
    await tx.insert(priceListPrices).values(
      prices.map((x) => ({
        organizationId: ctx.organizationId,
        projectId,
        priceListId: listId,
        ...x,
      })),
    )
  }
  if (fields.charges.length > 0) {
    await tx.insert(priceListCharges).values(
      fields.charges.map((c, i) => ({
        organizationId: ctx.organizationId,
        priceListId: listId,
        position: i + 1,
        name: c.name,
        basis: c.basis,
        amount: c.basis === 'fixed' ? (c.amount ?? null) : null,
        percent: c.basis === 'percent' ? (c.percent ?? null) : null,
        due: c.due,
      })),
    )
  }
}

/** The list as stored words for the audit trail: prices as "3-bed terrace ₦85,000,000" lines. */
async function listWords(tx: DbOrTx, ctx: ServiceContext, listId: string) {
  const [l] = await tx
    .select()
    .from(priceLists)
    .where(and(eq(priceLists.organizationId, ctx.organizationId), eq(priceLists.id, listId)))
  const prices = await tx
    .select({
      price: priceListPrices.price,
      typeName: unitTypes.name,
      unitNumber: units.number,
    })
    .from(priceListPrices)
    .leftJoin(
      unitTypes,
      and(
        eq(unitTypes.organizationId, priceListPrices.organizationId),
        eq(unitTypes.id, priceListPrices.unitTypeId),
      ),
    )
    .leftJoin(
      units,
      and(
        eq(units.organizationId, priceListPrices.organizationId),
        eq(units.id, priceListPrices.unitId),
      ),
    )
    .where(
      and(
        eq(priceListPrices.organizationId, ctx.organizationId),
        eq(priceListPrices.priceListId, listId),
      ),
    )
  const charges = await tx
    .select()
    .from(priceListCharges)
    .where(
      and(
        eq(priceListCharges.organizationId, ctx.organizationId),
        eq(priceListCharges.priceListId, listId),
      ),
    )
    .orderBy(asc(priceListCharges.position))
  const line = (x: { price: string; typeName: string | null; unitNumber: string | null }) =>
    `${x.typeName ?? x.unitNumber ?? ''} ${formatNaira(x.price)}`
  return {
    name: l?.name ?? null,
    effectiveFrom: l?.effectiveFrom ?? null,
    listNote: l?.note ?? null,
    prices:
      prices
        .filter((x) => x.typeName)
        .map(line)
        .sort()
        .join('; ') || null,
    unitPrices:
      prices
        .filter((x) => x.unitNumber)
        .map(line)
        .sort()
        .join('; ') || null,
    charges: charges.map(chargeWords).join('; ') || null,
  }
}

async function assertDraftDate(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: ProjectRecord,
  effectiveFrom: string,
  except: string | null,
  today: string,
): Promise<void> {
  if (effectiveFrom < today) throw pastDate()
  await assertDateFree(tx, ctx, p.id, effectiveFrom, except)
}

/** New price list: a draft. One per project. */
export async function createPriceList(
  ctx: ServiceContext,
  input: z.output<typeof createPriceListInput>,
  today: string = lagosTodayIso(),
): Promise<PriceListDetail> {
  return ctx.db.transaction(async (tx) => {
    const p = await lockWritableProject(tx, ctx, input.projectId)
    const [draft] = await tx
      .select({ name: priceLists.name })
      .from(priceLists)
      .where(
        and(
          eq(priceLists.organizationId, ctx.organizationId),
          eq(priceLists.projectId, p.id),
          eq(priceLists.status, 'draft'),
        ),
      )
    if (draft) throw draftExists(draft.name)
    await assertDraftDate(tx, ctx, p, input.effectiveFrom, null, today)
    await assertOwnSubjects(tx, ctx, p.id, input)
    const [l] = await tx
      .insert(priceLists)
      .values({
        organizationId: ctx.organizationId,
        projectId: p.id,
        name: input.name,
        effectiveFrom: input.effectiveFrom,
        note: input.note ?? null,
        createdByUserId: ctx.user.id,
      })
      .returning()
      .catch((e: unknown) => {
        if (isUniqueViolation(e, 'price_lists_one_draft')) throw draftExists('Another list')
        throw e
      })
    if (!l) throw new Error('price list insert returned nothing')
    await writeChildren(tx, ctx, p.id, l.id, input)
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.price_list.created',
      actor: actorOf(ctx),
      target: listTarget(l, p),
      after: await listWords(tx, ctx, l.id),
      metadata: { ...salesMetadata(p), priceListId: l.id },
    })
    return priceListDetail({ ...ctx, db: tx }, l.id, today)
  })
}

/** Locks the project and the list, which must be a draft not waiting for approval. */
async function lockEditableDraft(
  tx: DbOrTx,
  ctx: ServiceContext,
  listId: string,
): Promise<{ p: ProjectRecord; l: PriceListRecord }> {
  const projectId = await projectIdOf(tx, ctx, priceLists, listId)
  const p = await lockWritableProject(tx, ctx, projectId)
  const l = await lockPriceList(tx, ctx, p.id, listId)
  if (l.status === 'approved') throw pricesLocked()
  const pending = await pendingOf(tx, ctx, l.id)
  if (pending) throw waitingConflict(l.name, pending)
  return { p, l }
}

const listStale = (l: PriceListRecord) => ({ type: PRICE_LIST_SUBJECT, what: l.name })

/** Edit a draft not waiting: everything replaced, prices and charges included. */
export async function updatePriceList(
  ctx: ServiceContext,
  input: z.output<typeof updatePriceListInput>,
  today: string = lagosTodayIso(),
): Promise<PriceListDetail> {
  return ctx.db.transaction(async (tx) => {
    const { p, l } = await lockEditableDraft(tx, ctx, input.id)
    await assertFresh(tx, ctx, l, input.expectedVersion, listStale(l))
    await assertDraftDate(tx, ctx, p, input.effectiveFrom, l.id, today)
    await assertOwnSubjects(tx, ctx, p.id, input)
    const before = await listWords(tx, ctx, l.id)
    const scope = (table: typeof priceListPrices | typeof priceListCharges) =>
      and(eq(table.organizationId, ctx.organizationId), eq(table.priceListId, l.id))
    await tx.delete(priceListPrices).where(scope(priceListPrices))
    await tx.delete(priceListCharges).where(scope(priceListCharges))
    await writeChildren(tx, ctx, p.id, l.id, input)
    await tx
      .update(priceLists)
      .set({
        name: input.name,
        effectiveFrom: input.effectiveFrom,
        note: input.note ?? null,
        version: sql`${priceLists.version} + 1`,
      })
      .where(and(eq(priceLists.organizationId, ctx.organizationId), eq(priceLists.id, l.id)))
    const after = await listWords(tx, ctx, l.id)
    const keys = (Object.keys(after) as (keyof typeof after)[]).filter(
      (k) => before[k] !== after[k],
    )
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.price_list.updated',
      actor: actorOf(ctx),
      target: listTarget({ id: l.id, name: input.name }, p),
      before: Object.fromEntries(keys.map((k) => [k, before[k]])),
      after: Object.fromEntries(keys.map((k) => [k, after[k]])),
      metadata: { ...salesMetadata(p), priceListId: l.id },
    })
    return priceListDetail({ ...ctx, db: tx }, l.id, today)
  })
}

/** Delete a draft not waiting (its prices and charges go with it). */
export async function removePriceList(ctx: ServiceContext, input: { id: string }): Promise<void> {
  await ctx.db.transaction(async (tx) => {
    const { p, l } = await lockEditableDraft(tx, ctx, input.id)
    const before = await listWords(tx, ctx, l.id)
    await tx
      .delete(priceLists)
      .where(and(eq(priceLists.organizationId, ctx.organizationId), eq(priceLists.id, l.id)))
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.price_list.deleted',
      actor: actorOf(ctx),
      target: listTarget(l, p),
      before,
      metadata: { ...salesMetadata(p), priceListId: l.id },
    })
  })
}

/**
 * Send for approval: approved at once when no rule applies, else a request waits for Finance
 * (the router emails approvers after commit). Refuses a past or taken date and a list with no
 * price.
 */
export async function sendPriceList(
  ctx: ServiceContext,
  input: z.output<typeof sendPriceListInput>,
  today: string = lagosTodayIso(),
): Promise<PriceListSendOutput & { emails: EmailMessage[] }> {
  return ctx.db.transaction(async (tx) => {
    const { p, l } = await lockEditableDraft(tx, ctx, input.id)
    await assertFresh(tx, ctx, l, input.expectedVersion, listStale(l))
    await assertDraftDate(tx, ctx, p, l.effectiveFrom, l.id, today)
    const [priced] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(priceListPrices)
      .where(
        and(
          eq(priceListPrices.organizationId, ctx.organizationId),
          eq(priceListPrices.priceListId, l.id),
        ),
      )
    if ((priced?.n ?? 0) === 0) {
      throw badRequest('no_prices', 'Add at least one price before sending this list.')
    }
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.price_list.sent',
      actor: actorOf(ctx),
      target: listTarget(l, p),
      metadata: {
        ...salesMetadata(p),
        priceListId: l.id,
        ...(input.reason && { reason: input.reason }),
      },
    })
    const outcome = await requestOrRun(tx, ctx, priceListApprovePlugin, {
      payload: { priceListId: l.id, projectId: p.id, version: l.version },
      reason: input.reason,
    })
    return {
      outcome: outcome.ran ? ('approved' as const) : ('waiting' as const),
      list: await priceListDetail({ ...ctx, db: tx }, l.id, today),
      notice: outcome.ran ? outcome.result.notice : outcome.notice,
      emails: outcome.ran ? outcome.result.emails : outcome.emails,
    }
  })
}
