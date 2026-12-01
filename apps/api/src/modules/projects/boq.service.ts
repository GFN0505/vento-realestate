import {
  type addBoqItemInput,
  type BoqListOutput,
  type BoqSummary,
  isAmountTooLarge,
  lineAmount,
  type listBoqInput,
  MAX_BOQ_ITEMS,
  PHASE_LABELS,
  type ProjectPhase,
  type removeBoqItemInput,
  type updateBoqItemInput,
} from '@vento/shared'
import { and, eq, ilike, or, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import { boqItems, users } from '@/db/schema'
import { badRequest, conflict } from '@/lib/errors'
import { likePattern } from '@/lib/like'
import { pageOffset, toPage } from '@/lib/paginate'
import { recordAudit } from '@/modules/audit/audit.service'
import {
  boqSummary,
  itemCount,
  itemOrder,
  itemQuery,
  itemRow,
  nextSortOrder,
  toItemRows,
} from './boq-read'
import { refreshBudgets, refreshProgress } from './budget-writes'
import {
  assertLinkable,
  type ItemRecord,
  itemProjectId,
  loadArea,
  loadMaterial,
  loadPhase,
  lockItem,
  type MaterialRecord,
} from './costs-access'
import { assertWritable, loadProject, type ProjectRecord, projectTarget } from './project-access'

// The BoQ (plan §2, §5): items per phase, amount = quantity × rate. Every write runs in one
// transaction: lock the project, check the phase, area and material through it, write the item,
// refresh the touched phases' budgets and the stored %, then one audit event with before → after
// (decision 0034). The deferred phase_budget_matches trigger checks the budgets at commit.

type AddInput = z.output<typeof addBoqItemInput>
type UpdateInput = z.output<typeof updateBoqItemInput>

const AMOUNT_TOO_LARGE = 'Quantity × rate is too large. Check both.'

/** quantity × rate, or BAD_REQUEST `amount_too_large` when it can't be stored. */
function amountOf(quantity: string, rate: string): string {
  if (isAmountTooLarge(quantity, rate)) throw badRequest('amount_too_large', AMOUNT_TOO_LARGE)
  return lineAmount(quantity, rate)
}

/** A page of items (phase order, then position) with the whole BoQ's summary. */
export async function listBoq(
  ctx: ServiceContext,
  input: z.output<typeof listBoqInput>,
): Promise<BoqListOutput> {
  const p = await loadProject(ctx.db, ctx, input.projectId)
  // A phase of another project is NOT_FOUND, not an empty page.
  if (input.phaseId) await loadPhase(ctx.db, ctx, p.id, input.phaseId)
  const where = and(
    eq(boqItems.organizationId, ctx.organizationId),
    eq(boqItems.projectId, p.id),
    input.phaseId ? eq(boqItems.phaseId, input.phaseId) : undefined,
    input.search
      ? or(
          ilike(boqItems.description, likePattern(input.search)),
          ilike(boqItems.itemRef, likePattern(input.search)),
          ilike(boqItems.section, likePattern(input.search)),
          ilike(boqItems.specification, likePattern(input.search)),
        )
      : undefined,
  )
  const { limit, offset } = pageOffset(input)
  const [rows, [count], summary] = await runQueries(ctx.db, [
    () =>
      itemQuery(ctx.db)
        .where(where)
        .orderBy(...itemOrder)
        .limit(limit)
        .offset(offset),
    () => ctx.db.select({ n: sql<number>`count(*)::int` }).from(boqItems).where(where),
    () => boqSummary(ctx.db, ctx, p.id),
  ])
  return { ...toPage(await toItemRows(ctx.db, ctx, rows), input, count?.n ?? 0), summary }
}

/** One item by id, through projectScope: outside it, NOT_FOUND. */
export async function getBoqItem(
  ctx: ServiceContext,
  id: string,
): Promise<Awaited<ReturnType<typeof itemRow>>> {
  await itemProjectId(ctx.db, ctx, id)
  return itemRow(ctx.db, ctx, id)
}

type ItemWords = {
  description: string
  unit: string
  quantity: string
  rate: string
  amount: string
  phase: string
  material: string | null
  siteArea: string | null
  specification: string | null
  itemRef: string | null
  section: string | null
}

/** The audit trail's before → after keys, as words (phase label, material and area names). */
function wordsOf(
  item: Pick<
    ItemRecord,
    | 'description'
    | 'unit'
    | 'quantity'
    | 'rate'
    | 'amount'
    | 'specification'
    | 'itemRef'
    | 'section'
  >,
  phase: ProjectPhase,
  material: string | null,
  area: string | null,
): ItemWords {
  return {
    description: item.description,
    unit: item.unit,
    quantity: item.quantity,
    rate: item.rate,
    amount: item.amount,
    phase: PHASE_LABELS[phase],
    material,
    siteArea: area,
    specification: item.specification,
    itemRef: item.itemRef,
    section: item.section,
  }
}

async function auditItem(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: ProjectRecord,
  change: 'added' | 'edited' | 'removed',
  itemId: string,
  description: string,
  before: ItemWords | null,
  after: ItemWords | null,
): Promise<void> {
  const keys = Object.keys(after ?? before ?? {}) as (keyof ItemWords)[]
  // Only the fields that changed (all of them on add or remove). An edit that clears a field
  // records it as null, so the trail reads "Bill No. 2 → —"; add and remove leave empty ones out.
  const changed = keys.filter((k) => before?.[k] !== after?.[k])
  const pick = (w: ItemWords | null) =>
    w
      ? Object.fromEntries(
          changed.flatMap((k) => (w[k] === null && change !== 'edited' ? [] : [[k, w[k]]])),
        )
      : undefined
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'projects.boq.item_changed',
    actor: actorOf(ctx),
    target: projectTarget(p),
    before: pick(before),
    after: pick(after),
    metadata: { entityId: p.entityId, change, itemId, description },
  })
}

/** Lock the project (every BoQ write serialises on it) and refuse a read-only one. */
async function lockWritable(tx: DbOrTx, ctx: ServiceContext, projectId: string) {
  const p = await loadProject(tx, ctx, projectId, { lock: true })
  assertWritable(p)
  return p
}

/** The material for a link, locked FOR SHARE so its unit and archive state hold until commit. */
async function linkMaterial(
  tx: DbOrTx,
  ctx: ServiceContext,
  materialId: string | null | undefined,
  unit: string,
): Promise<MaterialRecord | null> {
  if (!materialId) return null
  const m = await loadMaterial(tx, ctx, materialId, { lock: 'share' })
  assertLinkable(m, unit)
  return m
}

/** Add item (projects.create). Appended to the end of its phase. */
export async function addBoqItem(
  ctx: ServiceContext,
  input: AddInput,
): Promise<{ item: Awaited<ReturnType<typeof itemRow>>; summary: BoqSummary }> {
  return ctx.db.transaction(async (tx) => {
    const p = await lockWritable(tx, ctx, input.projectId)
    const phase = await loadPhase(tx, ctx, p.id, input.phaseId)
    const area = input.areaId ? await loadArea(tx, ctx, p.id, input.areaId) : null
    const material = await linkMaterial(tx, ctx, input.materialId, input.unit)
    if ((await itemCount(tx, ctx, p.id)) >= MAX_BOQ_ITEMS) {
      throw conflict(
        'too_many_items',
        `${p.name} already has ${MAX_BOQ_ITEMS.toLocaleString('en-NG')} BoQ items, the most a project can have.`,
      )
    }
    const amount = amountOf(input.quantity, input.rate)
    const [row] = await tx
      .insert(boqItems)
      .values({
        organizationId: ctx.organizationId,
        projectId: p.id,
        phaseId: phase.id,
        areaId: area?.id ?? null,
        materialId: material?.id ?? null,
        itemRef: input.itemRef ?? null,
        section: input.section ?? null,
        description: input.description,
        specification: input.specification ?? null,
        unit: input.unit,
        quantity: input.quantity,
        rate: input.rate,
        amount,
        sortOrder: await nextSortOrder(tx, ctx, p.id, phase.id),
        createdByUserId: ctx.user.id,
      })
      .returning()
    if (!row) throw new Error('BoQ item insert failed')
    await refreshBudgets(tx, ctx, p.id, [phase.id])
    await refreshProgress(tx, ctx, p.id)
    const after = wordsOf(row, phase.phase, material?.name ?? null, area?.name ?? null)
    await auditItem(tx, ctx, p, 'added', row.id, row.description, null, after)
    return { item: await itemRow(tx, ctx, row.id), summary: await boqSummary(tx, ctx, p.id) }
  })
}

/** Who saved the item last: its last editor, else who added it. */
async function changedByName(tx: DbOrTx, item: ItemRecord): Promise<string> {
  const [row] = await tx
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, item.updatedByUserId ?? item.createdByUserId))
  return row?.name ?? 'Someone'
}

async function assertItemFresh(tx: DbOrTx, item: ItemRecord, expected: number): Promise<void> {
  if (item.version === expected) return
  const name = await changedByName(tx, item)
  throw conflict(
    'stale',
    `${name} changed this item a moment ago. Check the latest, then save again.`,
    { changedByName: name },
  )
}

/** The current names an item's words need (its phase, material and area). */
async function currentWords(tx: DbOrTx, ctx: ServiceContext, item: ItemRecord) {
  const phase = await loadPhase(tx, ctx, item.projectId, item.phaseId)
  const material = item.materialId ? await loadMaterial(tx, ctx, item.materialId) : null
  const area = item.areaId ? await areaName(tx, ctx, item) : null
  return { phase, words: wordsOf(item, phase.phase, material?.name ?? null, area) }
}

/** The item's area name, archived or not (an item keeps the area it was given). */
async function areaName(tx: DbOrTx, ctx: ServiceContext, item: ItemRecord) {
  const [row] = await tx
    .execute<{ name: string }>(sql`select name from project_areas
    where organization_id = ${ctx.organizationId} and id = ${item.areaId}`)
    .then((r) => r.rows)
  return row?.name ?? null
}

/**
 * Edit item (projects.edit): only the fields sent; null clears an optional one. Moving it to
 * another phase refreshes both. CONFLICT `stale` naming who saved.
 */
export async function updateBoqItem(
  ctx: ServiceContext,
  input: UpdateInput,
): Promise<{ item: Awaited<ReturnType<typeof itemRow>>; summary: BoqSummary }> {
  const projectId = await itemProjectId(ctx.db, ctx, input.id)
  return ctx.db.transaction(async (tx) => {
    const p = await lockWritable(tx, ctx, projectId)
    const item = await lockItem(tx, ctx, p.id, input.id)
    await assertItemFresh(tx, item, input.expectedVersion)
    const { words: before } = await currentWords(tx, ctx, item)
    const phase =
      input.phaseId && input.phaseId !== item.phaseId
        ? await loadPhase(tx, ctx, p.id, input.phaseId)
        : await loadPhase(tx, ctx, p.id, item.phaseId)
    const unit = input.unit ?? item.unit
    const materialId = input.materialId === undefined ? item.materialId : input.materialId
    const relink = materialId !== item.materialId || unit.toLowerCase() !== item.unit.toLowerCase()
    // A new link (or a new unit on an old one) must be to a live material in the same unit; an
    // unchanged link to a material archived since stays.
    const material = relink
      ? await linkMaterial(tx, ctx, materialId, unit)
      : materialId
        ? await loadMaterial(tx, ctx, materialId)
        : null
    const areaId = input.areaId === undefined ? item.areaId : input.areaId
    const area =
      areaId && areaId !== item.areaId
        ? await loadArea(tx, ctx, p.id, areaId)
        : areaId
          ? { id: areaId, name: await areaName(tx, ctx, item) }
          : null
    const quantity = input.quantity ?? item.quantity
    const rate = input.rate ?? item.rate
    const next = {
      phaseId: phase.id,
      areaId: area?.id ?? null,
      materialId: material?.id ?? null,
      itemRef: input.itemRef === undefined ? item.itemRef : input.itemRef,
      section: input.section === undefined ? item.section : input.section,
      description: input.description ?? item.description,
      specification: input.specification === undefined ? item.specification : input.specification,
      unit,
      quantity,
      rate,
      amount: amountOf(quantity, rate),
    }
    const after = wordsOf(next, phase.phase, material?.name ?? null, area?.name ?? null)
    const same =
      JSON.stringify(after) === JSON.stringify(before) &&
      next.phaseId === item.phaseId &&
      next.areaId === item.areaId &&
      next.materialId === item.materialId
    if (same)
      return { item: await itemRow(tx, ctx, item.id), summary: await boqSummary(tx, ctx, p.id) }
    await tx
      .update(boqItems)
      .set({
        ...next,
        // Appended to the end of the phase it moves to.
        ...(next.phaseId !== item.phaseId && {
          sortOrder: await nextSortOrder(tx, ctx, p.id, next.phaseId),
        }),
        version: sql`${boqItems.version} + 1`,
        updatedByUserId: ctx.user.id,
      })
      .where(and(eq(boqItems.organizationId, ctx.organizationId), eq(boqItems.id, item.id)))
    await refreshBudgets(tx, ctx, p.id, [item.phaseId, next.phaseId])
    await refreshProgress(tx, ctx, p.id)
    await auditItem(tx, ctx, p, 'edited', item.id, next.description, before, after)
    return { item: await itemRow(tx, ctx, item.id), summary: await boqSummary(tx, ctx, p.id) }
  })
}

/**
 * Remove item (projects.edit). Returns what the web's Undo sends back to addItem. Slice 4's PO
 * lines will refuse it with their restrict key (`item_costed`).
 */
export async function removeBoqItem(
  ctx: ServiceContext,
  input: z.output<typeof removeBoqItemInput>,
) {
  const projectId = await itemProjectId(ctx.db, ctx, input.id)
  return ctx.db.transaction(async (tx) => {
    const p = await lockWritable(tx, ctx, projectId)
    const item = await lockItem(tx, ctx, p.id, input.id)
    await assertItemFresh(tx, item, input.expectedVersion)
    const { words: before } = await currentWords(tx, ctx, item)
    await tx
      .delete(boqItems)
      .where(and(eq(boqItems.organizationId, ctx.organizationId), eq(boqItems.id, item.id)))
    await refreshBudgets(tx, ctx, p.id, [item.phaseId])
    await refreshProgress(tx, ctx, p.id)
    await auditItem(tx, ctx, p, 'removed', item.id, item.description, before, null)
    return {
      summary: await boqSummary(tx, ctx, p.id),
      removed: {
        projectId: p.id,
        phaseId: item.phaseId,
        description: item.description,
        specification: item.specification,
        unit: item.unit,
        quantity: item.quantity,
        rate: item.rate,
        materialId: item.materialId,
        areaId: item.areaId,
        itemRef: item.itemRef,
        section: item.section,
      },
    }
  })
}
