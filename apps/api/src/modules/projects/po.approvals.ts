import {
  type ApprovalChange,
  aboveBoq,
  auditDateText,
  Decimal,
  inPhaseOrder,
  lagosTodayIso,
  PHASE_LABELS,
  registrationBodyName,
  scoreWords,
  toMoneyString,
} from '@vento/shared'
import { and, asc, eq, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { Applies, ApprovalPlugin } from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import { contacts, projectPhases, purchaseOrderLines, purchaseOrders } from '@/db/schema'
import { formatNaira } from '@/lib/format'
import { NO_COST, phaseCosts } from './phase-costs'
import { PO_SUBJECT, poProjectId } from './po-access'
import {
  applyPoApproval,
  type PoApplied,
  type PoApprovePayload,
  poApprovePayload,
} from './po-approve'
import { lineSummary, lineWords, vatWords } from './po-values'
import { loadProject } from './project-access'
import { currentRegistrations, vendorStats } from './vendors-read'

// "Approve a purchase order" (projects.po.approve, plan §7). A PO's total incl. VAT is the
// amount; default rules send it to Finance over ₦5m and to Finance then an owner over ₦20m.
// Approvers need Projects approve and access to the PO's company and project (the engine, from
// the request's company and project); the maker can't approve their own (the engine).

type Line = {
  description: string
  unit: string
  quantity: string
  rate: string
  amount: string
  phaseId: string
  boqItemId: string | null
  boqRate: string | null
}

async function loadForDescribe(tx: DbOrTx, ctx: ServiceContext, poId: string) {
  const projectId = await poProjectId(tx, ctx, poId)
  const p = await loadProject(tx, ctx, projectId)
  const [po] = await tx
    .select({
      id: purchaseOrders.id,
      reference: purchaseOrders.reference,
      entityId: purchaseOrders.entityId,
      vendorId: purchaseOrders.vendorId,
      vendorName: contacts.name,
      subtotal: purchaseOrders.subtotal,
      vatRate: purchaseOrders.vatRate,
      vatAmount: purchaseOrders.vatAmount,
      total: purchaseOrders.total,
    })
    .from(purchaseOrders)
    .innerJoin(
      contacts,
      and(
        eq(contacts.organizationId, purchaseOrders.organizationId),
        eq(contacts.id, purchaseOrders.vendorId),
      ),
    )
    .where(and(eq(purchaseOrders.organizationId, ctx.organizationId), eq(purchaseOrders.id, poId)))
  if (!po) throw new Error('PO to describe is gone')
  const lines: Line[] = await tx
    .select({
      description: purchaseOrderLines.description,
      unit: purchaseOrderLines.unit,
      quantity: purchaseOrderLines.quantity,
      rate: purchaseOrderLines.rate,
      amount: purchaseOrderLines.amount,
      phaseId: purchaseOrderLines.phaseId,
      boqItemId: purchaseOrderLines.boqItemId,
      boqRate: purchaseOrderLines.boqRate,
    })
    .from(purchaseOrderLines)
    .where(
      and(
        eq(purchaseOrderLines.organizationId, ctx.organizationId),
        eq(purchaseOrderLines.purchaseOrderId, poId),
      ),
    )
    .orderBy(asc(purchaseOrderLines.position))
  return { p, po, lines }
}

const AUTHOR_REASON = 'Drafted or changed this PO'

/** The PO's drafter and everyone who changed the draft, from the PO and its audit trail. */
async function poAuthors(
  tx: DbOrTx,
  organizationId: string,
  poId: string,
): Promise<{ userId: string; reason: string }[]> {
  const { rows } = await tx.execute<{ user_id: string }>(sql`
    select po.created_by_user_id as user_id from purchase_orders po
    where po.organization_id = ${organizationId} and po.id = ${poId}
    union
    select e.actor_user_id from audit_events e
    join purchase_orders po on po.organization_id = e.organization_id and po.id = ${poId}
    where e.organization_id = ${organizationId} and e.target_type = 'project'
      and e.target_id = po.project_id and e.action = 'projects.po.updated'
      and e.metadata->>'poId' = ${poId} and e.actor_user_id is not null`)
  return rows.map((r) => ({ userId: r.user_id, reason: AUTHOR_REASON }))
}

/** "Line 2" → "800 bags · Cement 42.5R × ₦9,800 = ₦7,840,000 · ₦1,200 above BoQ". */
function lineChanges(lines: readonly Line[]): ApprovalChange[] {
  return lines.map((l, i) => {
    const above = aboveBoq(l.rate, l.boqRate)
    const flag =
      l.boqItemId === null ? ' · Not in the BoQ' : above ? ` · ${formatNaira(above)} above BoQ` : ''
    return { field: `Line ${i + 1}`, before: null, after: `${lineWords(l)}${flag}` }
  })
}

/**
 * "Substructure: ₦18,400,000 left after this PO" for each phase the PO touches: its budget,
 * less what's committed and spent there already, less this PO's lines before VAT.
 */
async function phaseLeft(
  tx: DbOrTx,
  ctx: ServiceContext,
  projectId: string,
  lines: readonly Line[],
): Promise<ApprovalChange[]> {
  const [phases, costs] = await runQueries(tx, [
    () =>
      tx
        .select({ id: projectPhases.id, phase: projectPhases.phase, budget: projectPhases.budget })
        .from(projectPhases)
        .where(
          and(
            eq(projectPhases.organizationId, ctx.organizationId),
            eq(projectPhases.projectId, projectId),
          ),
        ),
    () => phaseCosts(tx, ctx, [projectId]),
  ])
  const thisPo = new Map<string, Decimal>()
  for (const l of lines)
    thisPo.set(l.phaseId, (thisPo.get(l.phaseId) ?? new Decimal(0)).plus(l.amount))
  return inPhaseOrder(phases)
    .filter((ph) => thisPo.has(ph.id))
    .map((ph) => {
      const c = costs.get(ph.id) ?? NO_COST
      const left = new Decimal(ph.budget)
        .minus(c.committed)
        .minus(c.actual)
        .minus(thisPo.get(ph.id) ?? 0)
      const words = left.isNeg()
        ? `${formatNaira(toMoneyString(left.abs()))} over budget after this PO`
        : `${formatNaira(toMoneyString(left))} left after this PO`
      return { field: `${PHASE_LABELS[ph.phase]} budget`, before: null, after: words }
    })
}

/** "BUA Distributors Ltd · On time 92% · 4 POs" and its registration, as the approver checks. */
async function vendorChanges(
  tx: DbOrTx,
  ctx: ServiceContext,
  vendorId: string,
  vendorName: string,
): Promise<ApprovalChange[]> {
  const [stats, regs] = await runQueries(tx, [
    () => vendorStats(tx, ctx, [vendorId]),
    () => currentRegistrations(tx, ctx.organizationId, [vendorId], lagosTodayIso()),
  ])
  const s = stats.get(vendorId)
  const reg = regs.get(vendorId)
  return [
    {
      field: 'Vendor',
      before: null,
      after: s ? `${vendorName} · ${scoreWords(s.scorecard)}` : vendorName,
    },
    {
      field: 'Registration',
      before: null,
      after: reg
        ? `${registrationBodyName(reg.body, reg.bodyOther)} · expires ${auditDateText(reg.expiresOn)}`
        : 'None on record',
    },
  ]
}

export const poApprovePlugin: ApprovalPlugin<PoApprovePayload, PoApplied> = {
  key: 'projects.po.approve',
  // Sending a PO is Projects edit; checked on the maker again when the last approval lands.
  permission: { module: 'projects', action: 'edit' },
  payload: poApprovePayload,
  subject: (p) => ({ type: PO_SUBJECT, id: p.poId }),
  async describe(tx, ctx, payload) {
    const { p, po, lines } = await loadForDescribe(tx, ctx, payload.poId)
    const first = lines[0]
    const more = lines.length > 1 ? ` + ${lines.length - 1} more` : ''
    const vat: ApprovalChange[] = po.vatRate
      ? [{ field: `VAT ${vatWords(po.vatRate)}`, before: null, after: formatNaira(po.vatAmount) }]
      : []
    return {
      entityId: po.entityId,
      projectId: p.id,
      summary: {
        title: `${po.reference} · ${first ? lineSummary(first) : 'No lines'}${more} · ${po.vendorName}`,
        recordLabel: po.reference,
        recordLink: `/purchase-orders/${po.id}`,
        amount: { value: po.total, currency: 'NGN', ngnValue: po.total },
        changes: [
          { field: 'Project', before: null, after: `${p.name} · ${p.entityName}` },
          ...(await vendorChanges(tx, ctx, po.vendorId, po.vendorName)),
          ...lineChanges(lines),
          { field: 'Subtotal', before: null, after: formatNaira(po.subtotal) },
          ...vat,
          { field: 'Total', before: null, after: formatNaira(po.total) },
          ...(await phaseLeft(tx, ctx, p.id, lines)),
        ],
      },
    }
  },
  // Separation (security M1): whoever drafted or changed the PO doesn't approve it, even when
  // someone else sends it. The engine keeps the sender out itself.
  excluded: (tx, ctx, payload) => poAuthors(tx, ctx.organizationId, payload.poId),
  execute: (tx, ctx, payload, meta) => applyPoApproval(tx, ctx, payload, meta),
  async appliesTo(tx, ctx, subject): Promise<Applies> {
    // The company and project are the PO's (or the project's, for a PO not drafted yet), read
    // here, never the caller's (security M4). Outside scope: NOT_FOUND.
    if (subject.type === PO_SUBJECT) {
      const p = await loadProject(tx, ctx, await poProjectId(tx, ctx, subject.id))
      return { applies: true, entityId: p.entityId, projectId: p.id }
    }
    if (subject.type === 'project') {
      const p = await loadProject(tx, ctx, subject.id)
      return { applies: true, entityId: p.entityId, projectId: p.id }
    }
    return { applies: false, entityId: null }
  },
}
