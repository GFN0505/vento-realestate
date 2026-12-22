import { randomUUID } from 'node:crypto'
import {
  type addBoqItemInput,
  type BoqItemRow,
  type BoqListOutput,
  type BoqSummary,
  type BoqWaiting,
  editMovesMoney,
  type listBoqInput,
  type removeBoqItemInput,
  type updateBoqItemInput,
} from '@vento/shared'
import { and, eq, ilike, or, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { type RequestOrRunResult, requestOrRun } from '@/approvals/engine'
import { RAN_AT_ONCE } from '@/approvals/plugin'
import { runQueries } from '@/db/run-queries'
import { boqItems } from '@/db/schema'
import type { EmailMessage } from '@/email/mailer'
import { notFound } from '@/lib/errors'
import { likePattern } from '@/lib/like'
import { pageOffset, toPage } from '@/lib/paginate'
import { type BoqChangeResult, boqChangePlugin } from './boq-change.approvals'
import {
  type AddItemPayload,
  assertItemFresh,
  itemByChange,
  lockWritable,
  prepareAdd,
  prepareEdit,
  type RemovedItem,
  writeAdd,
  writeEdit,
  writeRemove,
} from './boq-change-apply'
import { assertNotWaiting, assertRoomToAsk, BOQ_SUBJECT } from './boq-pending'
import { boqSummary, itemOrder, itemQuery, itemRow, toItemRows } from './boq-read'
import { assertItemNotCosted } from './costed'
import { itemProjectId, loadPhase, lockItem } from './costs-access'
import { loadProject } from './project-access'

// The BoQ (plan §2, §5): items per phase, amount = quantity × rate. Every write runs in one
// transaction (boq-change-apply.ts holds the writes). Once the project's original budget is kept,
// a change that moves money (add, remove, quantity, rate, unit or phase) goes through
// `projects.boq.change` instead (decision 0038): with a rule it waits and nothing changes;
// wording-only edits and projects without one run at once. Emails go after commit (the router).

type AddInput = z.output<typeof addBoqItemInput>
type UpdateInput = z.output<typeof updateBoqItemInput>
type Mail = { emails: EmailMessage[] }

const WAITING_ITEM =
  'A change to this item is waiting for approval. Cancel the request first, or wait for the decision.'

/** The `waiting` a mutation answers with when its change was sent for approval. */
export function waitingOf(
  outcome: Extract<RequestOrRunResult<BoqChangeResult>, { ran: false }>,
): BoqWaiting {
  return { requestId: outcome.requestId, waitingOn: outcome.waitingOn, notice: outcome.notice }
}

/** The kind's own result from a change that ran (at once, or with nobody else to approve). */
export function ranAs<K extends BoqChangeResult['kind']>(
  result: BoqChangeResult,
  kind: K,
): Extract<BoqChangeResult, { kind: K }> {
  if (result.kind !== kind) throw new Error(`A BoQ ${kind} ran as ${result.kind}`)
  return result as Extract<BoqChangeResult, { kind: K }>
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

/**
 * Add item (projects.create). Appended to the end of its phase. On a baselined project it goes
 * through `projects.boq.change`: while it waits there's no item yet (`item: null`).
 */
export async function addBoqItem(
  ctx: ServiceContext,
  input: AddInput,
): Promise<{ item: BoqItemRow | null; summary: BoqSummary; waiting: BoqWaiting | null } & Mail> {
  return ctx.db.transaction(async (tx) => {
    const p = await lockWritable(tx, ctx, input.projectId)
    // A retry of an add that already ran (at once, or once approved) answers with its item.
    const replayed = input.changeId ? await itemByChange(tx, ctx, input.changeId) : null
    if (replayed) {
      if (replayed.projectId !== p.id) throw notFound()
      return {
        item: await itemRow(tx, ctx, replayed.id),
        summary: await boqSummary(tx, ctx, p.id),
        waiting: null,
        emails: [],
      }
    }
    const payload: AddItemPayload = {
      kind: 'add',
      // Any UUID names the request's subject; a retry with the phone's id finds it waiting.
      changeId: input.changeId ?? randomUUID(),
      projectId: p.id,
      phaseId: input.phaseId,
      description: input.description,
      specification: input.specification ?? null,
      unit: input.unit,
      quantity: input.quantity,
      rate: input.rate,
      materialId: input.materialId ?? null,
      areaId: input.areaId ?? null,
      itemRef: input.itemRef ?? null,
      section: input.section ?? null,
    }
    // Checked before anything is asked, so a request is only ever made for an add that can run.
    const prepared = await prepareAdd(tx, ctx, p, payload)
    if (!p.budgetBaselinedAt) {
      const done = await writeAdd(tx, ctx, p, payload, prepared, RAN_AT_ONCE)
      return { item: done.item, summary: done.summary, waiting: null, emails: [] }
    }
    await assertRoomToAsk(tx, ctx, p.id)
    const outcome = await requestOrRun(tx, ctx, boqChangePlugin, {
      payload,
      reason: input.reason,
    })
    if (outcome.ran) {
      const done = ranAs(outcome.result, 'add')
      return { item: done.item, summary: done.summary, waiting: null, emails: done.emails }
    }
    return {
      item: null,
      summary: await boqSummary(tx, ctx, p.id),
      waiting: waitingOf(outcome),
      emails: outcome.emails,
    }
  })
}

/**
 * Edit item (projects.edit): only the fields sent; null clears an optional one. Moving it to
 * another phase refreshes both. CONFLICT `stale` naming who saved. On a baselined project a new
 * quantity, rate, unit or phase waits for approval (the item answers unchanged); wording runs at once,
 * and nothing changes an item while a change to it waits (`waiting_for_approval`).
 */
export async function updateBoqItem(
  ctx: ServiceContext,
  input: UpdateInput,
): Promise<{ item: BoqItemRow; summary: BoqSummary; waiting: BoqWaiting | null } & Mail> {
  const { id, expectedVersion, reason, ...changes } = input
  const projectId = await itemProjectId(ctx.db, ctx, id)
  return ctx.db.transaction(async (tx) => {
    const p = await lockWritable(tx, ctx, projectId)
    const item = await lockItem(tx, ctx, p.id, id)
    await assertItemFresh(tx, item, expectedVersion)
    const baselined = p.budgetBaselinedAt !== null
    if (baselined) {
      await assertNotWaiting(tx, ctx, { type: BOQ_SUBJECT.item, id: item.id }, WAITING_ITEM)
    }
    const prepared = await prepareEdit(tx, ctx, p, item, changes)
    if (prepared.same) {
      return {
        item: await itemRow(tx, ctx, item.id),
        summary: await boqSummary(tx, ctx, p.id),
        waiting: null,
        emails: [],
      }
    }
    if (!baselined || !editMovesMoney(item, changes)) {
      const done = await writeEdit(tx, ctx, p, item, prepared, RAN_AT_ONCE)
      return { item: done.item, summary: done.summary, waiting: null, emails: [] }
    }
    await assertRoomToAsk(tx, ctx, p.id)
    const outcome = await requestOrRun(tx, ctx, boqChangePlugin, {
      payload: { kind: 'edit', itemId: item.id, projectId: p.id, expectedVersion, changes },
      reason,
    })
    if (outcome.ran) {
      const done = ranAs(outcome.result, 'edit')
      return { item: done.item, summary: done.summary, waiting: null, emails: done.emails }
    }
    return {
      item: await itemRow(tx, ctx, item.id),
      summary: await boqSummary(tx, ctx, p.id),
      waiting: waitingOf(outcome),
      emails: outcome.emails,
    }
  })
}

/**
 * Remove item (projects.edit). Returns what the web's Undo sends back to addItem (null while the
 * removal waits for approval on a baselined project). An item a PO or request names stays
 * (CONFLICT `item_costed`; the restrict keys back it up).
 */
export async function removeBoqItem(
  ctx: ServiceContext,
  input: z.output<typeof removeBoqItemInput>,
): Promise<
  { summary: BoqSummary; removed: RemovedItem | null; waiting: BoqWaiting | null } & Mail
> {
  const projectId = await itemProjectId(ctx.db, ctx, input.id)
  return ctx.db.transaction(async (tx) => {
    const p = await lockWritable(tx, ctx, projectId)
    const item = await lockItem(tx, ctx, p.id, input.id)
    await assertItemFresh(tx, item, input.expectedVersion)
    // Before asking anyone to approve a removal that can't run (slice 4, `item_costed`).
    await assertItemNotCosted(tx, ctx.organizationId, item.id)
    if (!p.budgetBaselinedAt) {
      const done = await writeRemove(tx, ctx, p, item, RAN_AT_ONCE)
      return { summary: done.summary, removed: done.removed, waiting: null, emails: [] }
    }
    await assertNotWaiting(tx, ctx, { type: BOQ_SUBJECT.item, id: item.id }, WAITING_ITEM)
    await assertRoomToAsk(tx, ctx, p.id)
    const outcome = await requestOrRun(tx, ctx, boqChangePlugin, {
      payload: {
        kind: 'remove',
        itemId: item.id,
        projectId: p.id,
        expectedVersion: input.expectedVersion,
      },
      reason: input.reason,
    })
    if (outcome.ran) {
      const done = ranAs(outcome.result, 'remove')
      return { summary: done.summary, removed: done.removed, waiting: null, emails: done.emails }
    }
    return {
      summary: await boqSummary(tx, ctx, p.id),
      removed: null,
      waiting: waitingOf(outcome),
      emails: outcome.emails,
    }
  })
}
