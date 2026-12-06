import {
  type cancelPoInput,
  type closePoInput,
  committedOnLine,
  type createPoInput,
  Decimal,
  lagosTodayIso,
  lineAmount,
  OPEN_PO_STATUSES,
  type PoDetail,
  type PoSendOutput,
  type PoSuggestOutput,
  type poLineInput,
  poReference,
  type sendPoInput,
  type suggestPoInput,
  toMoneyString,
  type updatePoInput,
} from '@vento/shared'
import { and, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { cancelPendingFor, requestOrRun } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import {
  auditEvents,
  boqItems,
  materialRequestLines,
  materialRequests,
  materials,
  projectPhases,
  purchaseOrderLines,
  purchaseOrders,
} from '@/db/schema'
import type { EmailMessage } from '@/email/mailer'
import { nextNumber } from '@/lib/counters'
import { badRequest, conflict, isUniqueViolation, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { ACTOR_STANDING, actorFor } from '@/modules/audit/audit-read.service'
import { lockOrganization } from '@/modules/organization/organization.service'
import { findRuleOn } from '@/platform/statutory'
import { lockWritable } from './boq-change-apply'
import { assertLinkable, loadArea } from './costs-access'
import { hasLiveReceipt, poLinesWithAccepted } from './goods-read'
import { latestRates } from './materials-read'
import { poApprovePlugin } from './po.approvals'
import {
  lockPo,
  notDraftConflict,
  PO_SUBJECT,
  type PoRecord,
  pendingPoRequest,
  poMetadata,
  poProjectId,
  usableVendor,
  waitingConflict,
} from './po-access'
import { poDetail } from './po-read'
import { lineWords, priceLines } from './po-values'
import { loadProject, type ProjectRecord, projectTarget } from './project-access'
import { refreshRequestStatuses } from './requests.service'
import { vendorLatestRates, vendorOptionsFor } from './vendors-read'

// Purchase orders (plan §2, §5): drafted with a number, priced with VAT from the dated rule,
// sent (issued at once, or through `projects.po.approve`), closed or cancelled. Every write
// locks the project, then the PO, as BoQ writes do; cancelling a waiting draft takes the
// organization first, as the engine's decide does. Approved POs don't change (0043).

type LineInput = z.output<typeof poLineInput>
type Mail = { emails: EmailMessage[] }

type PreparedLine = {
  kind: LineInput['kind']
  boqItemId: string | null
  phaseId: string
  materialId: string | null
  description: string
  unit: string
  quantity: string
  rate: string
  amount: string
  boqRate: string | null
  requestLineId: string | null
}

const sameUnit = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/**
 * Every line checked against the project: its phase, BoQ item (same phase and unit; the item's
 * material), material (live, same unit) and request line (this project's, not cancelled, not on
 * another PO). Anything outside the project is NOT_FOUND. The request lines are locked.
 */
async function prepareLines(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: ProjectRecord,
  lines: readonly LineInput[],
): Promise<PreparedLine[]> {
  const org = ctx.organizationId
  const ids = <K extends keyof LineInput>(k: K) =>
    [...new Set(lines.flatMap((l) => (l[k] ? [l[k] as string] : [])))] as string[]
  const itemIds = ids('boqItemId')
  const requestLineIds = ids('requestLineId')
  const phases = await tx
    .select({ id: projectPhases.id, phase: projectPhases.phase })
    .from(projectPhases)
    .where(and(eq(projectPhases.organizationId, org), eq(projectPhases.projectId, p.id)))
  const items = itemIds.length
    ? await tx
        .select({
          id: boqItems.id,
          phaseId: boqItems.phaseId,
          unit: boqItems.unit,
          rate: boqItems.rate,
          materialId: boqItems.materialId,
          description: boqItems.description,
        })
        .from(boqItems)
        .where(
          and(
            eq(boqItems.organizationId, org),
            eq(boqItems.projectId, p.id),
            inArray(boqItems.id, itemIds),
          ),
        )
    : []
  const itemById = new Map(items.map((i) => [i.id, i]))
  const materialIds = [
    ...new Set([
      ...ids('materialId'),
      ...items.flatMap((i) => (i.materialId ? [i.materialId] : [])),
    ]),
  ]
  const mats = materialIds.length
    ? await tx
        .select({
          id: materials.id,
          name: materials.name,
          unit: materials.unit,
          group: materials.group,
          version: materials.version,
          archivedAt: materials.archivedAt,
        })
        .from(materials)
        .where(and(eq(materials.organizationId, org), inArray(materials.id, materialIds)))
        // Their units hold until commit (materials_unit_fixed counts PO lines).
        .for('share')
    : []
  const materialById = new Map(mats.map((m) => [m.id, m]))
  const requestLines = requestLineIds.length
    ? await tx
        .select({
          id: materialRequestLines.id,
          reference: materialRequests.reference,
          position: materialRequestLines.position,
          status: materialRequests.status,
          purchaseOrderLineId: materialRequestLines.purchaseOrderLineId,
        })
        .from(materialRequestLines)
        .innerJoin(
          materialRequests,
          and(
            eq(materialRequests.organizationId, materialRequestLines.organizationId),
            eq(materialRequests.id, materialRequestLines.requestId),
          ),
        )
        .where(
          and(
            eq(materialRequestLines.organizationId, org),
            eq(materialRequestLines.projectId, p.id),
            inArray(materialRequestLines.id, requestLineIds),
          ),
        )
        .orderBy(materialRequestLines.id)
        .for('update', { of: materialRequestLines })
    : []
  const requestLineById = new Map(requestLines.map((r) => [r.id, r]))
  const phaseIds = new Set(phases.map((ph) => ph.id))
  const seen = new Set<string>()
  return lines.map((l) => {
    if (!phaseIds.has(l.phaseId)) throw notFound()
    const item = l.boqItemId ? itemById.get(l.boqItemId) : null
    if (l.boqItemId && !item) throw notFound()
    if (item && item.phaseId !== l.phaseId) {
      throw conflict(
        'phase_mismatch',
        `${item.description} is in another phase in the BoQ. Keep the line in its phase.`,
      )
    }
    if (item && !sameUnit(item.unit, l.unit)) {
      throw conflict(
        'unit_mismatch',
        `${item.description} is measured per ${item.unit} in the BoQ; this line is in ${l.unit}.`,
      )
    }
    const materialId = item?.materialId ?? l.materialId ?? null
    if (materialId) {
      const m = materialById.get(materialId)
      if (!m) throw notFound()
      // A BoQ item's own material shares its unit already (boq_items_same_unit).
      if (!item?.materialId) assertLinkable(m, l.unit)
    }
    if (l.requestLineId) {
      const rl = requestLineById.get(l.requestLineId)
      if (!rl) throw notFound()
      if (rl.status === 'cancelled') {
        throw conflict('request_cancelled', `${rl.reference} was cancelled.`)
      }
      if (rl.purchaseOrderLineId || seen.has(rl.id)) {
        throw conflict(
          'request_line_taken',
          `Line ${rl.position} of ${rl.reference} is on another PO line already.`,
        )
      }
      seen.add(rl.id)
    }
    return {
      kind: l.kind,
      boqItemId: item?.id ?? null,
      phaseId: l.phaseId,
      materialId,
      description: l.description,
      unit: item?.unit ?? l.unit,
      quantity: l.quantity,
      rate: l.rate,
      amount: lineAmount(l.quantity, l.rate),
      boqRate: item?.rate ?? null,
      requestLineId: l.requestLineId ?? null,
    }
  })
}

/** Inserts the lines and ties each request line to its PO line; returns the requests touched. */
async function writeLines(
  tx: DbOrTx,
  ctx: ServiceContext,
  po: Pick<PoRecord, 'id' | 'projectId'>,
  lines: readonly PreparedLine[],
): Promise<string[]> {
  const rows = await tx
    .insert(purchaseOrderLines)
    .values(
      lines.map((l, i) => ({
        organizationId: ctx.organizationId,
        projectId: po.projectId,
        purchaseOrderId: po.id,
        position: i + 1,
        kind: l.kind,
        boqItemId: l.boqItemId,
        phaseId: l.phaseId,
        materialId: l.materialId,
        description: l.description,
        unit: l.unit,
        quantity: l.quantity,
        rate: l.rate,
        amount: l.amount,
        boqRate: l.boqRate,
      })),
    )
    .returning({ id: purchaseOrderLines.id, position: purchaseOrderLines.position })
  const lineAt = new Map(rows.map((r) => [r.position, r.id]))
  const linked = lines.flatMap((l, i) =>
    l.requestLineId ? [{ requestLineId: l.requestLineId, lineId: lineAt.get(i + 1) }] : [],
  )
  // One statement ties every request line to its PO line.
  if (linked.length > 0) {
    const values = sql.join(
      linked.map((l) => sql`(${l.requestLineId}::uuid, ${l.lineId}::uuid)`),
      sql`, `,
    )
    await tx
      .execute(sql`
        update material_request_lines rl set purchase_order_line_id = v.line_id, updated_at = now()
        from (values ${values}) as v(id, line_id)
        where rl.organization_id = ${ctx.organizationId} and rl.id = v.id`)
      .catch((error: unknown) => {
        throw isUniqueViolation(error, 'material_request_lines_po_line_unique')
          ? conflict('request_line_taken', 'A request line is on another PO line already.')
          : error
      })
  }
  return requestsOf(
    tx,
    ctx.organizationId,
    linked.map((l) => l.requestLineId),
  )
}

async function requestsOf(tx: DbOrTx, org: string, requestLineIds: readonly string[]) {
  if (requestLineIds.length === 0) return []
  const rows = await tx
    .selectDistinct({ requestId: materialRequestLines.requestId })
    .from(materialRequestLines)
    .where(
      and(
        eq(materialRequestLines.organizationId, org),
        inArray(materialRequestLines.id, [...requestLineIds]),
      ),
    )
  return rows.map((r) => r.requestId)
}

/** Lets go of the request lines this PO's lines held; returns the requests touched. */
async function releaseRequestLines(tx: DbOrTx, ctx: ServiceContext, poId: string) {
  const rows = await tx
    .update(materialRequestLines)
    .set({ purchaseOrderLineId: null })
    .where(
      and(
        eq(materialRequestLines.organizationId, ctx.organizationId),
        isNotNull(materialRequestLines.purchaseOrderLineId),
        sql`${materialRequestLines.purchaseOrderLineId} in (select l.id from purchase_order_lines l
          where l.organization_id = ${ctx.organizationId} and l.purchase_order_id = ${poId})`,
      ),
    )
    .returning({ requestId: materialRequestLines.requestId })
  return [...new Set(rows.map((r) => r.requestId))]
}

async function linesOf(tx: DbOrTx, org: string, poId: string) {
  return tx
    .select({
      description: purchaseOrderLines.description,
      unit: purchaseOrderLines.unit,
      quantity: purchaseOrderLines.quantity,
      rate: purchaseOrderLines.rate,
    })
    .from(purchaseOrderLines)
    .where(
      and(eq(purchaseOrderLines.organizationId, org), eq(purchaseOrderLines.purchaseOrderId, poId)),
    )
    .orderBy(purchaseOrderLines.position)
}

function assertDeliverBy(deliverBy: string, poDate: string): void {
  if (deliverBy < poDate) {
    throw badRequest('deliver_by_past', 'Choose a delivery date on or after today.')
  }
}

/**
 * New purchase order (projects.create): a draft numbered now (question 16), priced on today's
 * VAT rule. Request lines it orders are taken (a draft counts). CONFLICT `registration_expired`,
 * `vendor_archived`, `project_archived`, `unit_mismatch`, `phase_mismatch`,
 * `request_line_taken`, `vat_rule_missing`.
 */
export async function createPo(
  ctx: ServiceContext,
  input: z.output<typeof createPoInput>,
  today: string = lagosTodayIso(),
): Promise<PoDetail> {
  assertDeliverBy(input.deliverBy, today)
  return ctx.db.transaction(async (tx) => {
    const p = await lockWritable(tx, ctx, input.projectId)
    const vendor = await usableVendor(tx, ctx, input.vendorId, today)
    const area = input.areaId ? await loadArea(tx, ctx, p.id, input.areaId) : null
    const lines = await prepareLines(tx, ctx, p, input.lines)
    const money = await priceLines(tx, lines, vendor.vatRegistered, today)
    const reference = poReference(await nextNumber(tx, ctx.organizationId, 'purchase_order'))
    const [po] = await tx
      .insert(purchaseOrders)
      .values({
        organizationId: ctx.organizationId,
        entityId: p.entityId,
        projectId: p.id,
        reference,
        vendorId: vendor.id,
        poDate: today,
        deliverBy: input.deliverBy,
        areaId: area?.id ?? null,
        siteContactName: input.siteContactName ?? null,
        siteContactPhone: input.siteContactPhone ?? null,
        paymentTerms: input.paymentTerms === undefined ? vendor.paymentTerms : input.paymentTerms,
        ...money,
        createdByUserId: ctx.user.id,
      })
      .returning()
    if (!po) throw new Error('PO insert failed')
    const requestIds = await writeLines(tx, ctx, po, lines)
    await refreshRequestStatuses(tx, ctx.organizationId, requestIds)
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.po.created',
      actor: actorOf(ctx),
      target: projectTarget(p),
      metadata: {
        ...poMetadata(po),
        vendorName: vendor.name,
        lines: lines.map(lineWords),
        ...(requestIds.length > 0 && { requestIds }),
      },
    })
    return poDetail(tx, ctx, po.id, today)
  })
}

/** Who last drafted, changed or sent the PO (for `stale`). */
async function poChangedBy(tx: DbOrTx, organizationId: string, poId: string): Promise<string> {
  const [row] = await tx
    .select({
      actorUserId: auditEvents.actorUserId,
      actorName: auditEvents.actorName,
      actorStanding: ACTOR_STANDING,
    })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.organizationId, organizationId),
        eq(auditEvents.targetType, 'project'),
        inArray(auditEvents.action, [
          'projects.po.created',
          'projects.po.updated',
          'projects.po.sent',
        ]),
        sql`${auditEvents.metadata}->>'poId' = ${poId}`,
      ),
    )
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
    .limit(1)
  return row ? actorFor(row).name : 'Someone'
}

/** A draft nobody is approving, at the version the page loaded; else the matching CONFLICT. */
async function assertEditableDraft(
  tx: DbOrTx,
  ctx: ServiceContext,
  po: PoRecord,
  expectedVersion: number,
): Promise<void> {
  if (po.status !== 'draft') throw notDraftConflict(po.reference, po.status)
  const pending = await pendingPoRequest(tx, ctx, po.id)
  if (pending) throw waitingConflict(po.reference, pending)
  if (po.version !== expectedVersion) {
    const name = await poChangedBy(tx, ctx.organizationId, po.id)
    throw conflict(
      'stale',
      `${name} changed ${po.reference} a moment ago. Check the latest, then save again.`,
      { changedByName: name },
    )
  }
}

type Words = Record<string, string | null>

async function poWords(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: ProjectRecord,
  po: Pick<
    PoRecord,
    | 'id'
    | 'deliverBy'
    | 'areaId'
    | 'siteContactName'
    | 'siteContactPhone'
    | 'paymentTerms'
    | 'total'
  >,
  vendorName: string,
): Promise<Words> {
  const area = po.areaId ? await loadArea(tx, ctx, p.id, po.areaId).catch(() => null) : null
  return {
    vendor: vendorName,
    deliverBy: po.deliverBy,
    siteArea: area?.name ?? null,
    siteContactName: po.siteContactName,
    // A person's number: the trail says it changed, never what it is (NDPA).
    siteContactPhone: po.siteContactPhone ? 'Recorded' : null,
    paymentTerms: po.paymentTerms,
    lines: (await linesOf(tx, ctx.organizationId, po.id)).map(lineWords).join('; '),
    total: po.total,
  }
}

function changed(before: Words, after: Words) {
  const keys = Object.keys(after).filter((k) => before[k] !== after[k])
  return {
    before: Object.fromEntries(keys.map((k) => [k, before[k] ?? null])),
    after: Object.fromEntries(keys.map((k) => [k, after[k] ?? null])),
  }
}

/**
 * Edit a draft (projects.create): only the fields sent; `lines` replaces them all (request lines
 * dropped go back to waiting). Re-priced on today's rule. CONFLICT `not_draft`,
 * `waiting_for_approval`, `stale`, and create's.
 */
export async function updatePo(
  ctx: ServiceContext,
  input: z.output<typeof updatePoInput>,
  today: string = lagosTodayIso(),
): Promise<PoDetail> {
  const projectId = await poProjectId(ctx.db, ctx, input.id)
  return ctx.db.transaction(async (tx) => {
    const p = await lockWritable(tx, ctx, projectId)
    const po = await lockPo(tx, ctx, p.id, input.id)
    await assertEditableDraft(tx, ctx, po, input.expectedVersion)
    const wasVendor = await usableVendorName(tx, ctx, po.vendorId)
    const before = await poWords(tx, ctx, p, po, wasVendor)
    const vendor = await usableVendor(tx, ctx, input.vendorId ?? po.vendorId, today)
    const deliverBy = input.deliverBy ?? po.deliverBy
    assertDeliverBy(deliverBy, today)
    const areaId = input.areaId === undefined ? po.areaId : input.areaId
    if (areaId && areaId !== po.areaId) await loadArea(tx, ctx, p.id, areaId)
    let touched: string[] = []
    if (input.lines) {
      touched = await releaseRequestLines(tx, ctx, po.id)
      await tx
        .delete(purchaseOrderLines)
        .where(
          and(
            eq(purchaseOrderLines.organizationId, ctx.organizationId),
            eq(purchaseOrderLines.purchaseOrderId, po.id),
          ),
        )
      const lines = await prepareLines(tx, ctx, p, input.lines)
      touched = [...new Set([...touched, ...(await writeLines(tx, ctx, po, lines))])]
    }
    const money = await priceLines(
      tx,
      await linesOf(tx, ctx.organizationId, po.id),
      vendor.vatRegistered,
      today,
    )
    const pick = <T>(v: T | undefined, was: T) => (v === undefined ? was : v)
    const [next] = await tx
      .update(purchaseOrders)
      .set({
        vendorId: vendor.id,
        poDate: today,
        deliverBy,
        areaId,
        siteContactName: pick(input.siteContactName, po.siteContactName),
        siteContactPhone: pick(input.siteContactPhone, po.siteContactPhone),
        paymentTerms: pick(input.paymentTerms, po.paymentTerms),
        ...money,
        version: sql`${purchaseOrders.version} + 1`,
        updatedByUserId: ctx.user.id,
      })
      .where(
        and(eq(purchaseOrders.organizationId, ctx.organizationId), eq(purchaseOrders.id, po.id)),
      )
      .returning()
    if (!next) throw new Error('PO update failed')
    await refreshRequestStatuses(tx, ctx.organizationId, touched)
    const diff = changed(before, await poWords(tx, ctx, p, next, vendor.name))
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.po.updated',
      actor: actorOf(ctx),
      target: projectTarget(p),
      ...diff,
      metadata: poMetadata(next),
    })
    return poDetail(tx, ctx, po.id, today)
  })
}

async function usableVendorName(tx: DbOrTx, ctx: ServiceContext, vendorId: string) {
  const { rows } = await tx.execute<{ name: string }>(
    sql`select name from contacts where organization_id = ${ctx.organizationId} and id = ${vendorId}`,
  )
  return rows[0]?.name ?? 'A vendor'
}

/**
 * Issue PO / Send for approval (projects.edit): re-prices on today (the PO date, and VAT on the
 * rule in force then), bumps the version, then `requestOrRun`: no rule issues it at once; a rule
 * saves a request (with the approver's Why?) and nothing else changes until the last approval.
 * CONFLICT as update, plus the engine's refusals; BAD_REQUEST `deliver_by_past`, `reason_required`.
 */
export async function sendPo(
  ctx: ServiceContext,
  input: z.output<typeof sendPoInput>,
  today: string = lagosTodayIso(),
): Promise<PoSendOutput & Mail> {
  const projectId = await poProjectId(ctx.db, ctx, input.id)
  return ctx.db.transaction(async (tx) => {
    const p = await lockWritable(tx, ctx, projectId)
    const po = await lockPo(tx, ctx, p.id, input.id)
    await assertEditableDraft(tx, ctx, po, input.expectedVersion)
    const vendor = await usableVendor(tx, ctx, po.vendorId, today)
    assertDeliverBy(po.deliverBy, today)
    const money = await priceLines(
      tx,
      await linesOf(tx, ctx.organizationId, po.id),
      vendor.vatRegistered,
      today,
    )
    const [sent] = await tx
      .update(purchaseOrders)
      .set({
        poDate: today,
        ...money,
        version: sql`${purchaseOrders.version} + 1`,
        updatedByUserId: ctx.user.id,
      })
      .where(
        and(eq(purchaseOrders.organizationId, ctx.organizationId), eq(purchaseOrders.id, po.id)),
      )
      .returning()
    if (!sent) throw new Error('PO send failed')
    const outcome = await requestOrRun(tx, ctx, poApprovePlugin, {
      payload: { poId: po.id, projectId: p.id, version: sent.version, total: sent.total },
      reason: input.reason,
    })
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.po.sent',
      actor: actorOf(ctx),
      target: projectTarget(p),
      metadata: {
        ...poMetadata(sent),
        outcome: outcome.ran ? 'approved' : 'waiting',
        ...(!outcome.ran && { approvalRequestId: outcome.requestId }),
      },
    })
    return {
      po: await poDetail(tx, ctx, po.id, today),
      outcome: outcome.ran ? ('approved' as const) : ('waiting' as const),
      notice: outcome.ran ? outcome.result.notice : outcome.notice,
      emails: outcome.ran ? outcome.result.emails : outcome.emails,
    }
  })
}

/**
 * Close PO (projects.edit): an approved or partly received PO stops expecting goods; what's left
 * leaves committed cost. CONFLICT `po_not_open`.
 */
export async function closePo(
  ctx: ServiceContext,
  input: z.output<typeof closePoInput>,
): Promise<PoDetail> {
  const projectId = await poProjectId(ctx.db, ctx, input.id)
  return ctx.db.transaction(async (tx) => {
    const p = await lockWritable(tx, ctx, projectId)
    const po = await lockPo(tx, ctx, p.id, input.id)
    if (!(OPEN_PO_STATUSES as readonly string[]).includes(po.status)) {
      throw conflict('po_not_open', `${po.reference} isn't open, so there's nothing to close.`)
    }
    // What's still to come leaves committed cost: ordered − accepted (not reversed), per line.
    const released = toMoneyString(
      (await poLinesWithAccepted(tx, ctx.organizationId, po.id)).reduce(
        (a, l) => a.plus(committedOnLine(l.quantity, l.accepted, l.rate)),
        new Decimal(0),
      ),
    )
    await tx
      .update(purchaseOrders)
      .set({
        status: 'closed',
        closedAt: new Date(),
        closedByUserId: ctx.user.id,
        closedReason: input.reason,
        updatedByUserId: ctx.user.id,
      })
      .where(
        and(eq(purchaseOrders.organizationId, ctx.organizationId), eq(purchaseOrders.id, po.id)),
      )
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.po.closed',
      actor: actorOf(ctx),
      target: projectTarget(p),
      metadata: { ...poMetadata(po), reason: input.reason, released },
    })
    return poDetail(tx, ctx, po.id)
  })
}

/**
 * Cancel PO (projects.edit): a draft (its waiting request is cancelled with it) or an approved
 * PO nothing has arrived on. Its request lines go back to waiting. CONFLICT
 * `po_partly_received` ("Part of this order has arrived. Close it instead."), `po_not_open`.
 */
export async function cancelPo(
  ctx: ServiceContext,
  input: z.output<typeof cancelPoInput>,
): Promise<PoDetail> {
  const projectId = await poProjectId(ctx.db, ctx, input.id)
  return ctx.db.transaction(async (tx) => {
    // The organization first: a waiting request is locked below, as decide locks them.
    await lockOrganization(tx, ctx.organizationId)
    const p = await lockWritable(tx, ctx, projectId)
    const po = await lockPo(tx, ctx, p.id, input.id)
    // A receipt of rejected goods only leaves the PO approved, but something still arrived.
    if (
      po.status === 'partially_received' ||
      po.status === 'received' ||
      (po.status === 'approved' && (await hasLiveReceipt(tx, ctx.organizationId, po.id)))
    ) {
      throw conflict('po_partly_received', 'Part of this order has arrived. Close it instead.')
    }
    if (po.status !== 'draft' && po.status !== 'approved') {
      throw conflict('po_not_open', `${po.reference} is ${po.status} already.`)
    }
    const requestCancelled =
      po.status === 'draft' &&
      (await cancelPendingFor(
        tx,
        ctx,
        'projects.po.approve',
        { type: PO_SUBJECT, id: po.id },
        `${po.reference} was cancelled`,
      ))
    const touched = await releaseRequestLines(tx, ctx, po.id)
    const withdrawn = await withdrawPoRates(tx, ctx, po)
    await tx
      .update(purchaseOrders)
      .set({
        status: 'cancelled',
        cancelledAt: new Date(),
        cancelledByUserId: ctx.user.id,
        cancelledReason: input.reason,
        updatedByUserId: ctx.user.id,
      })
      .where(
        and(eq(purchaseOrders.organizationId, ctx.organizationId), eq(purchaseOrders.id, po.id)),
      )
    await refreshRequestStatuses(tx, ctx.organizationId, touched)
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.po.cancelled',
      actor: actorOf(ctx),
      target: projectTarget(p),
      metadata: {
        ...poMetadata(po),
        reason: input.reason,
        requestCancelled,
        ratesWithdrawn: withdrawn,
      },
    })
    return poDetail(tx, ctx, po.id)
  })
}

/**
 * A cancelled PO's prices leave the library (reviewer 1): its `po` rates are withdrawn with the
 * PO's number as the reason, each audited as a withdrawal is. Returns how many.
 */
async function withdrawPoRates(
  tx: DbOrTx,
  ctx: ServiceContext,
  po: Pick<PoRecord, 'id' | 'reference'>,
): Promise<number> {
  const reason = `${po.reference} was cancelled`
  const { rows } = await tx.execute<{
    id: string
    material_id: string
    material_name: string
    rate: string
  }>(sql`
    update material_rates r set withdrawn_at = now(), withdrawn_by_user_id = ${ctx.user.id},
      withdrawn_reason = ${reason}, updated_at = now()
    from purchase_order_lines l, materials m
    where r.organization_id = ${ctx.organizationId} and r.withdrawn_at is null
      and l.organization_id = r.organization_id and l.id = r.purchase_order_line_id
      and l.purchase_order_id = ${po.id}
      and m.organization_id = r.organization_id and m.id = r.material_id
    returning r.id, r.material_id, m.name as material_name, r.rate::text as rate`)
  for (const r of rows) {
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.rate.withdrawn',
      actor: actorOf(ctx),
      target: { type: 'material', id: r.material_id, label: r.material_name },
      metadata: { rateId: r.id, rate: r.rate, reason, poId: po.id },
    })
  }
  return rows.length
}

const VENDOR_SUGGESTIONS = 10

/**
 * Rate pre-fill and the vendor picker's order (projects.view): for each line, this vendor's
 * latest rate for its material, else the library's latest, else the BoQ rate; vendors who priced
 * the most of these materials first, then the lowest sum of their latest rates.
 */
export async function suggestPo(
  ctx: ServiceContext,
  input: z.output<typeof suggestPoInput>,
  today: string = lagosTodayIso(),
): Promise<PoSuggestOutput> {
  const p = await loadProject(ctx.db, ctx, input.projectId)
  const org = ctx.organizationId
  const itemIds = input.lines.flatMap((l) => ('boqItemId' in l ? [l.boqItemId] : []))
  const items = itemIds.length
    ? await ctx.db
        .select({ id: boqItems.id, materialId: boqItems.materialId, rate: boqItems.rate })
        .from(boqItems)
        .where(
          and(
            eq(boqItems.organizationId, org),
            eq(boqItems.projectId, p.id),
            inArray(boqItems.id, itemIds),
          ),
        )
    : []
  const itemById = new Map(items.map((i) => [i.id, i]))
  const asked = input.lines.map((l) => {
    if ('boqItemId' in l) {
      const item = itemById.get(l.boqItemId)
      if (!item) throw notFound()
      return { materialId: item.materialId, boqRate: item.rate }
    }
    return { materialId: l.materialId, boqRate: null }
  })
  const materialIds = [...new Set(asked.flatMap((a) => (a.materialId ? [a.materialId] : [])))]
  const [library, own, candidates, [last], vat] = await runQueries(ctx.db, [
    () => latestRates(ctx.db, org, materialIds),
    () =>
      input.vendorId
        ? vendorLatestRates(ctx.db, org, [input.vendorId], materialIds)
        : Promise.resolve(
            new Map<string, { materialId: string; rate: string; rateOn: string }[]>(),
          ),
    () => vendorCandidates(ctx.db, org, materialIds),
    () =>
      ctx.db
        .select({
          siteContactName: purchaseOrders.siteContactName,
          siteContactPhone: purchaseOrders.siteContactPhone,
        })
        .from(purchaseOrders)
        .where(and(eq(purchaseOrders.organizationId, org), eq(purchaseOrders.projectId, p.id)))
        .orderBy(desc(purchaseOrders.createdAt), desc(purchaseOrders.id))
        .limit(1),
    // The rate createPo would use today; whether it applies depends on the vendor picked.
    () => findRuleOn(ctx.db, 'vat.standard_rate', today),
  ])
  const ownRates = new Map(
    (input.vendorId ? (own.get(input.vendorId) ?? []) : []).map(
      (r: { materialId: string; rate: string; rateOn: string }) => [r.materialId, r],
    ),
  )
  const lines = asked.map((a) => {
    const mine = a.materialId ? ownRates.get(a.materialId) : undefined
    if (mine) return { rate: mine.rate, source: 'vendor' as const, rateOn: mine.rateOn }
    const lib = a.materialId ? library.get(a.materialId) : undefined
    if (lib) return { rate: lib.rate, source: 'library' as const, rateOn: lib.rateOn }
    if (a.boqRate && new Decimal(a.boqRate).gt(0)) {
      return { rate: a.boqRate, source: 'boq' as const, rateOn: null }
    }
    return null
  })
  return {
    lines,
    vendors: await vendorOptionsFor(ctx.db, ctx, candidates, materialIds, today),
    lastDeliverTo: last ?? null,
    vatRate: vat?.value ?? null,
  }
}

/** Live vendors who priced any of these materials: most priced, then cheapest, at most 10. */
async function vendorCandidates(
  db: DbOrTx,
  org: string,
  materialIds: readonly string[],
): Promise<string[]> {
  if (materialIds.length === 0) return []
  const ids = sql.join(
    materialIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  const { rows } = await db.execute<{ vendor_id: string }>(sql`
    with latest as (
      select distinct on (r.vendor_id, r.material_id) r.vendor_id, r.rate
      from material_rates r
      join vendor_profiles v on v.organization_id = r.organization_id
        and v.contact_id = r.vendor_id and v.archived_at is null
      where r.organization_id = ${org} and r.vendor_id is not null
        and r.material_id in (${ids}) and r.withdrawn_at is null
      order by r.vendor_id, r.material_id, r.rate_on desc, r.created_at desc
    )
    select vendor_id from latest
    group by vendor_id
    order by count(*) desc, sum(rate) asc, vendor_id
    limit ${VENDOR_SUGGESTIONS}`)
  return rows.map((r) => r.vendor_id)
}
