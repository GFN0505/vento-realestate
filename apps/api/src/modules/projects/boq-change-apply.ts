import {
  type BoqItemRow,
  type BoqSummary,
  hasPermission,
  isAmountTooLarge,
  lineAmount,
  MAX_BOQ_ITEMS,
  PHASE_LABELS,
  type ProjectPhase,
  type removedBoqItem,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { StaleError } from '@/approvals/errors'
import { approvalMetadata, type ExecuteMeta, type ExecuteResult } from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import { boqItems, users } from '@/db/schema'
import { badRequest, conflict } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { boqSummary, itemCount, itemRow, nextSortOrder } from './boq-read'
import { refreshBudgets, refreshProgress } from './budget-writes'
import { assertItemNotCosted, itemCostedRace } from './costed'
import {
  assertLinkable,
  type ItemRecord,
  loadArea,
  loadMaterial,
  loadPhase,
  lockItem,
  type MaterialRecord,
} from './costs-access'
import { assertWritable, loadProject, type ProjectRecord, projectTarget } from './project-access'

// The BoQ item writes (plan §5, decision 0034), moved out of boq.service so they run the same way
// at once and as the `projects.boq.change` approval's execute (decision 0038). Every write locks
// the project, checks the phase, area and material through it, writes the item, refreshes the
// touched phases' budgets and the stored %, then audits once with before → after (and, after an
// approval, who approved). The deferred phase_budget_matches trigger checks the budgets at commit.

const money = z.string().regex(/^\d{1,12}\.\d{2}$/)
const quantity = z.string().regex(/^\d{1,11}\.\d{3}$/)

/** A new item, as the server normalised the add's input. */
export const addItemPayload = z.object({
  kind: z.literal('add'),
  /** The request's subject: made on the phone (or here), so a retried add asks once. */
  changeId: z.uuid(),
  projectId: z.uuid(),
  phaseId: z.uuid(),
  description: z.string(),
  specification: z.string().nullable(),
  unit: z.string(),
  quantity,
  rate: money,
  materialId: z.uuid().nullable(),
  areaId: z.uuid().nullable(),
  itemRef: z.string().nullable(),
  section: z.string().nullable(),
})
export type AddItemPayload = z.infer<typeof addItemPayload>

/** What an edit changes: only the fields sent; null clears an optional one. */
export const itemChanges = z.object({
  phaseId: z.uuid().optional(),
  description: z.string().optional(),
  specification: z.string().nullable().optional(),
  unit: z.string().optional(),
  quantity: quantity.optional(),
  rate: money.optional(),
  materialId: z.uuid().nullable().optional(),
  areaId: z.uuid().nullable().optional(),
  itemRef: z.string().nullable().optional(),
  section: z.string().nullable().optional(),
})
export type ItemChanges = z.infer<typeof itemChanges>

export const editItemPayload = z.object({
  kind: z.literal('edit'),
  itemId: z.uuid(),
  projectId: z.uuid(),
  /** The item's version when asked: a change since makes the request out of date. */
  expectedVersion: z.number().int().min(1),
  changes: itemChanges,
})
export type EditItemPayload = z.infer<typeof editItemPayload>

export const removeItemPayload = z.object({
  kind: z.literal('remove'),
  itemId: z.uuid(),
  projectId: z.uuid(),
  expectedVersion: z.number().int().min(1),
})
export type RemoveItemPayload = z.infer<typeof removeItemPayload>

export type RemovedItem = z.infer<typeof removedBoqItem>
export type ItemApplied = ExecuteResult & { item: BoqItemRow; summary: BoqSummary }
export type RemoveApplied = ExecuteResult & { summary: BoqSummary; removed: RemovedItem }

const AMOUNT_TOO_LARGE = 'Quantity × rate is too large. Check both.'

/** quantity × rate, or BAD_REQUEST `amount_too_large` when it can't be stored. */
function amountOf(q: string, r: string): string {
  if (isAmountTooLarge(q, r)) throw badRequest('amount_too_large', AMOUNT_TOO_LARGE)
  return lineAmount(q, r)
}

/** Lock the project (every BoQ write serialises on it) and refuse a read-only one. */
export async function lockWritable(tx: DbOrTx, ctx: ServiceContext, projectId: string) {
  const p = await loadProject(tx, ctx, projectId, { lock: true })
  assertWritable(p)
  return p
}

/** Edits, removals and Undo need Projects edit: checked again when an approval lands. */
export function assertCanEdit(ctx: Pick<ServiceContext, 'member'>): void {
  if (!hasPermission(ctx.member.permissions, 'projects', 'edit')) {
    throw new StaleError('The maker can no longer edit the BoQ')
  }
}

export type ItemWords = {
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

type WordsSource = Pick<
  ItemRecord,
  'description' | 'unit' | 'quantity' | 'rate' | 'amount' | 'specification' | 'itemRef' | 'section'
>

/** The audit trail's before → after keys, as words (phase label, material and area names). */
function wordsOf(
  item: WordsSource,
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
  item: { id: string; description: string },
  words: { before: ItemWords | null; after: ItemWords | null },
  meta: ExecuteMeta,
): Promise<void> {
  const { before, after } = words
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
    metadata: {
      entityId: p.entityId,
      change,
      itemId: item.id,
      description: item.description,
      ...approvalMetadata(meta),
    },
  })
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

/** Who saved the item last: its last editor, else who added it. */
async function changedByName(tx: DbOrTx, item: ItemRecord): Promise<string> {
  const [row] = await tx
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, item.updatedByUserId ?? item.createdByUserId))
  return row?.name ?? 'Someone'
}

/** CONFLICT `stale` naming who saved; after an approval it expires the request instead. */
export async function assertItemFresh(
  tx: DbOrTx,
  item: ItemRecord,
  expected: number,
): Promise<void> {
  if (item.version === expected) return
  const name = await changedByName(tx, item)
  throw conflict(
    'stale',
    `${name} changed this item a moment ago. Check the latest, then save again.`,
    { changedByName: name },
  )
}

/** The item's area name, archived or not (an item keeps the area it was given). */
async function areaName(tx: DbOrTx, ctx: ServiceContext, item: ItemRecord) {
  const [row] = await tx
    .execute<{ name: string }>(sql`select name from project_areas
    where organization_id = ${ctx.organizationId} and id = ${item.areaId}`)
    .then((r) => r.rows)
  return row?.name ?? null
}

/** The current names an item's words need (its phase, material and area). */
async function currentWords(tx: DbOrTx, ctx: ServiceContext, item: ItemRecord) {
  const phase = await loadPhase(tx, ctx, item.projectId, item.phaseId)
  const material = item.materialId ? await loadMaterial(tx, ctx, item.materialId) : null
  const area = item.areaId ? await areaName(tx, ctx, item) : null
  return { phase, words: wordsOf(item, phase.phase, material?.name ?? null, area) }
}

// ---------------------------------------------------------------------------------------------
// Add

export type PreparedAdd = {
  phase: Awaited<ReturnType<typeof loadPhase>>
  area: { id: string; name: string } | null
  material: MaterialRecord | null
  amount: string
}

/** Every check an add makes before writing, so a request is never made for one that can't run. */
export async function prepareAdd(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: ProjectRecord,
  input: AddItemPayload,
): Promise<PreparedAdd> {
  const phase = await loadPhase(tx, ctx, p.id, input.phaseId)
  const area = input.areaId ? await loadArea(tx, ctx, p.id, input.areaId) : null
  const material = await linkMaterial(tx, ctx, input.materialId, input.unit)
  if ((await itemCount(tx, ctx, p.id)) >= MAX_BOQ_ITEMS) {
    throw conflict(
      'too_many_items',
      `${p.name} already has ${MAX_BOQ_ITEMS.toLocaleString('en-NG')} BoQ items, the most a project can have.`,
    )
  }
  return { phase, area, material, amount: amountOf(input.quantity, input.rate) }
}

/** Writes a prepared add, appended to the end of its phase. The caller holds the project's lock. */
export async function writeAdd(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: ProjectRecord,
  input: AddItemPayload,
  prepared: PreparedAdd,
  meta: ExecuteMeta,
): Promise<ItemApplied> {
  const { phase, area, material, amount } = prepared
  const [row] = await tx
    .insert(boqItems)
    .values({
      organizationId: ctx.organizationId,
      projectId: p.id,
      phaseId: phase.id,
      areaId: area?.id ?? null,
      materialId: material?.id ?? null,
      itemRef: input.itemRef,
      section: input.section,
      description: input.description,
      specification: input.specification,
      unit: input.unit,
      quantity: input.quantity,
      rate: input.rate,
      amount,
      sortOrder: await nextSortOrder(tx, ctx, p.id, phase.id),
      changeId: input.changeId,
      createdByUserId: ctx.user.id,
    })
    .returning()
  if (!row) throw new Error('BoQ item insert failed')
  await refreshBudgets(tx, ctx, p.id, [phase.id])
  await refreshProgress(tx, ctx, p.id)
  const after = wordsOf(row, phase.phase, material?.name ?? null, area?.name ?? null)
  await auditItem(tx, ctx, p, 'added', row, { before: null, after }, meta)
  return {
    notice: 'Item added',
    emails: [],
    afterCommit: null,
    item: await itemRow(tx, ctx, row.id),
    summary: await boqSummary(tx, ctx, p.id),
  }
}

/** The item an add with this change id made, if it ran already (security L7). */
export async function itemByChange(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId'>,
  changeId: string,
): Promise<{ id: string; projectId: string } | null> {
  const [row] = await tx
    .select({ id: boqItems.id, projectId: boqItems.projectId })
    .from(boqItems)
    .where(and(eq(boqItems.organizationId, ctx.organizationId), eq(boqItems.changeId, changeId)))
  return row ?? null
}

/** Add item, as the approval's execute (or at once when no rule applies). */
export async function applyAddItem(
  tx: DbOrTx,
  ctx: ServiceContext,
  input: AddItemPayload,
  meta: ExecuteMeta,
): Promise<ItemApplied> {
  const p = await lockWritable(tx, ctx, input.projectId)
  if (await itemByChange(tx, ctx, input.changeId)) {
    throw new StaleError('This add already ran')
  }
  return writeAdd(tx, ctx, p, input, await prepareAdd(tx, ctx, p, input), meta)
}

// ---------------------------------------------------------------------------------------------
// Edit

export type PreparedEdit = {
  next: {
    phaseId: string
    areaId: string | null
    materialId: string | null
    itemRef: string | null
    section: string | null
    description: string
    specification: string | null
    unit: string
    quantity: string
    rate: string
    amount: string
  }
  before: ItemWords
  after: ItemWords
  /** Nothing would change: the edit is a no-op. */
  same: boolean
}

/** The item as the edit would leave it, every link checked. The caller holds both locks. */
export async function prepareEdit(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: ProjectRecord,
  item: ItemRecord,
  input: ItemChanges,
): Promise<PreparedEdit> {
  const { words: before } = await currentWords(tx, ctx, item)
  const moving = Boolean(input.phaseId && input.phaseId !== item.phaseId)
  // A costed item stays in its phase, so it and its PO lines never disagree (question 11).
  if (moving) await assertItemNotCosted(tx, ctx.organizationId, item.id)
  const phase =
    input.phaseId && moving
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
  const q = input.quantity ?? item.quantity
  const r = input.rate ?? item.rate
  const next = {
    phaseId: phase.id,
    areaId: area?.id ?? null,
    materialId: material?.id ?? null,
    itemRef: input.itemRef === undefined ? item.itemRef : input.itemRef,
    section: input.section === undefined ? item.section : input.section,
    description: input.description ?? item.description,
    specification: input.specification === undefined ? item.specification : input.specification,
    unit,
    quantity: q,
    rate: r,
    amount: amountOf(q, r),
  }
  const after = wordsOf(next, phase.phase, material?.name ?? null, area?.name ?? null)
  const same =
    JSON.stringify(after) === JSON.stringify(before) &&
    next.phaseId === item.phaseId &&
    next.areaId === item.areaId &&
    next.materialId === item.materialId
  return { next, before, after, same }
}

/** Writes a prepared edit (a move appends it to its new phase). The caller holds both locks. */
export async function writeEdit(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: ProjectRecord,
  item: ItemRecord,
  prepared: PreparedEdit,
  meta: ExecuteMeta,
): Promise<ItemApplied> {
  const { next, before, after } = prepared
  await tx
    .update(boqItems)
    .set({
      ...next,
      ...(next.phaseId !== item.phaseId && {
        sortOrder: await nextSortOrder(tx, ctx, p.id, next.phaseId),
      }),
      version: sql`${boqItems.version} + 1`,
      updatedByUserId: ctx.user.id,
    })
    .where(and(eq(boqItems.organizationId, ctx.organizationId), eq(boqItems.id, item.id)))
  await refreshBudgets(tx, ctx, p.id, [item.phaseId, next.phaseId])
  await refreshProgress(tx, ctx, p.id)
  await auditItem(
    tx,
    ctx,
    p,
    'edited',
    { id: item.id, description: next.description },
    { before, after },
    meta,
  )
  return {
    notice: 'Item saved',
    emails: [],
    afterCommit: null,
    item: await itemRow(tx, ctx, item.id),
    summary: await boqSummary(tx, ctx, p.id),
  }
}

/** Edit item, as the approval's execute: the item must be as it was when asked. */
export async function applyUpdateItem(
  tx: DbOrTx,
  ctx: ServiceContext,
  input: EditItemPayload,
  meta: ExecuteMeta,
): Promise<ItemApplied> {
  assertCanEdit(ctx)
  const p = await lockWritable(tx, ctx, input.projectId)
  const item = await lockItem(tx, ctx, p.id, input.itemId)
  await assertItemFresh(tx, item, input.expectedVersion)
  const prepared = await prepareEdit(tx, ctx, p, item, input.changes)
  if (prepared.same) throw new StaleError('The item already reads as the change asked')
  return writeEdit(tx, ctx, p, item, prepared, meta)
}

// ---------------------------------------------------------------------------------------------
// Remove

/** Removes the item; returns what the web's Undo sends back to addItem. Caller holds both locks. */
export async function writeRemove(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: ProjectRecord,
  item: ItemRecord,
  meta: ExecuteMeta,
): Promise<RemoveApplied> {
  const { words: before } = await currentWords(tx, ctx, item)
  await assertItemNotCosted(tx, ctx.organizationId, item.id)
  await tx
    .delete(boqItems)
    .where(and(eq(boqItems.organizationId, ctx.organizationId), eq(boqItems.id, item.id)))
    .catch(itemCostedRace)
  await refreshBudgets(tx, ctx, p.id, [item.phaseId])
  await refreshProgress(tx, ctx, p.id)
  await auditItem(tx, ctx, p, 'removed', item, { before, after: null }, meta)
  return {
    notice: 'Item removed',
    emails: [],
    afterCommit: null,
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
}

/** Remove item, as the approval's execute: the item must be as it was when asked. */
export async function applyRemoveItem(
  tx: DbOrTx,
  ctx: ServiceContext,
  input: RemoveItemPayload,
  meta: ExecuteMeta,
): Promise<RemoveApplied> {
  assertCanEdit(ctx)
  const p = await lockWritable(tx, ctx, input.projectId)
  const item = await lockItem(tx, ctx, p.id, input.itemId)
  await assertItemFresh(tx, item, input.expectedVersion)
  return writeRemove(tx, ctx, p, item, meta)
}
