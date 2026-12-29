import {
  type ApprovalChange,
  approvalTaxIdText,
  BILL_CHANGER_EXCLUDED,
  BILL_MAKER_EXCLUDED,
  type Bill,
  type BillLine,
  billApprovalTitle,
  dueDateText,
  moneyText,
  moreLinesText,
  PHASE_LABELS,
  PROJECT_COST_ROLE_LABELS,
  percentText,
  quantityWithUnit,
  vatOnPoText,
  vatTreatmentText,
  WHT_UNVERIFIED_NOTE,
  whtAboutText,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { ApprovalPlugin } from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import type { ApprovalExclusion } from '@/db/schema'
import { notFound } from '@/lib/errors'
import { BILL_ACTION, BILL_TARGET, type BillPayload, billPayload } from './approvals-keys'
import { approveBill, releaseBill } from './approve'
import { readBill } from './read'
import { inCompanies } from './scope'

// `finance.bill.approve` (Finance slice 8 plan §5 "Approval plug-in", rule 11): any amount, one
// step, Finance or Owner by default; refused with no rule and with nobody else to approve (money,
// decision 0026). The approver reads the company, the vendor and its tax standing, the invoice and
// its dates, each line (a PO line against what was received and the deliveries it takes; a free
// line by what it is), a rate other than the PO's, the VAT and how it posts, any line without VAT
// and why, the PO's own VAT when it differs, the rounding, and WHT at today's rules. Whoever made
// the bill or changed the draft can't approve it. The last approval posts it (approve.ts); a
// request that ends otherwise hands it back as a draft.

export { BILL_ACTION, BILL_TARGET, type BillPayload, billPayload } from './approvals-keys'

type BillForApproval = { id: string; entity_id: string }

/** The bill in the caller's companies; null outside them or the organization. */
export async function billForApproval(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  billId: string,
): Promise<BillForApproval | null> {
  const result = await tx.execute<BillForApproval>(sql`
    select b.id, b.entity_id from vendor_bills b
    where b.organization_id = ${ctx.organizationId} and b.id = ${billId}
      and ${inCompanies(ctx.member, sql`b.entity_id`)}
  `)
  return result.rows[0] ?? null
}

/**
 * Whoever made the bill, and anyone who changed the draft since (rule 11). Read in the
 * organization only, not the viewer's companies: who may approve is the bill's fact, the same
 * for every viewer (a viewer outside the company gets no other list, only none to act on).
 */
async function excludedFromBill(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: BillPayload,
): Promise<ApprovalExclusion[]> {
  const made = await tx.execute<{ id: string; created_by_user_id: string }>(sql`
    select id, created_by_user_id from vendor_bills
    where organization_id = ${ctx.organizationId} and id = ${p.billId}
  `)
  const b = made.rows[0]
  if (!b) return []
  const changers = await tx.execute<{ user_id: string }>(sql`
    select distinct actor_user_id as user_id from audit_events
    where organization_id = ${ctx.organizationId} and target_type = ${BILL_TARGET}
      and target_id = ${b.id} and action = 'finance.bill.updated' and actor_user_id is not null
    order by actor_user_id
  `)
  const out: ApprovalExclusion[] = [{ userId: b.created_by_user_id, reason: BILL_MAKER_EXCLUDED }]
  for (const r of changers.rows) {
    if (r.user_id !== b.created_by_user_id) {
      out.push({ userId: r.user_id, reason: BILL_CHANGER_EXCLUDED })
    }
  }
  return out
}

const naira = (v: string) => moneyText(v, 'NGN')

/** Lines spelled out on the request; the bill page shows them all. */
const LINES_SHOWN = 20

/** "BUA Distributors Ltd · TIN ••••0001 · VAT registered"; a person's tax ID only as on file. */
function vendorWords(b: Bill): string {
  const t = b.vendorTax
  const tax = approvalTaxIdText(t.kind, t.taxId)
  const vat = t.vatRegistered ? 'VAT registered' : 'Not VAT registered'
  const resident = t.resident ? null : 'Not resident in Nigeria'
  return [b.vendor.name, tax, vat, resident].filter(Boolean).join(' · ')
}

/** One line in plain words, with what the approver must see beside it. */
function lineWords(l: BillLine, b: Bill): string {
  const vat = l.vat === 'none' ? ` · No VAT${l.noVatReason ? `: ${l.noVatReason}` : ''}` : ''
  if (l.kind === 'po') {
    const unit = l.unit ?? ''
    const m = b.match?.lines.find((x) => x.purchaseOrderLineId === l.purchaseOrderLineId)
    const received = m
      ? ` · ${quantityWithUnit(m.received, unit)} received of ${quantityWithUnit(m.ordered, unit)}`
      : ''
    const grns = [...new Set(l.takes.map((t) => t.reference))].join(', ')
    const rate = l.rateDiffers ? ` · ${l.rateDiffers}` : ''
    return `${quantityWithUnit(l.quantity ?? '0', unit)} · ${l.description} × ${naira(l.rate ?? '0')} = ${naira(l.amount)}${received}${grns ? ` · ${grns}` : ''}${rate}${vat}`
  }
  if (l.kind === 'project') {
    const where = [l.project?.name, l.phase ? PHASE_LABELS[l.phase.phase] : null]
      .filter(Boolean)
      .join(' · ')
    const role = l.costRole ? PROJECT_COST_ROLE_LABELS[l.costRole] : 'Project cost'
    return `Project cost (${role.toLowerCase()}) · ${where} · ${l.description} · ${naira(l.amount)}${vat}`
  }
  if (l.kind === 'account') {
    const account = l.account ? `${l.account.code} ${l.account.name}` : 'Account'
    const project = l.project ? ` · ${l.project.name}` : ''
    return `${account}${project} · ${l.description} · ${naira(l.amount)}${vat}`
  }
  return `Invoice from the old books · ${l.description} · ${naira(l.amount)}`
}

/** What the approver reads, field by field; the VAT treatment is the one the request stores. */
function changesOf(b: Bill, p: BillPayload): ApprovalChange[] {
  const row = (field: string, after: string): ApprovalChange => ({ field, before: null, after })
  const out: ApprovalChange[] = [
    row('Company', b.companyName),
    row('Vendor', vendorWords(b)),
    row(
      'Invoice',
      `${b.invoiceNumber} · dated ${dueDateText(b.invoiceDate)}${b.purchaseOrder ? ` · ${b.purchaseOrder}` : ''}`,
    ),
    row('Bill date', dueDateText(b.billDate)),
    row('Due', dueDateText(b.dueDate)),
    ...b.lines.slice(0, LINES_SHOWN).map((l) => row(`Line ${l.position}`, lineWords(l, b))),
  ]
  if (b.lines.length > LINES_SHOWN) {
    out.push(row('Lines', moreLinesText(b.lines.length - LINES_SHOWN)))
  }
  out.push(row('Amount', naira(b.totals.subtotal)))
  if (b.vatRule) {
    const how = vatTreatmentText(p.vatOnCosts)
    out.push(row(`VAT ${percentText(b.vatRule.rate)}`, `${naira(b.totals.vat)} · ${how}`))
  }
  if (b.vatOnPo) out.push(row('VAT on the PO', vatOnPoText(b.vatOnPo)))
  if (b.totals.rounding !== '0.00') out.push(row('Rounding', naira(b.totals.rounding)))
  out.push(row('Total', naira(b.total)))
  for (const w of (b.whtPreview?.lines ?? []).slice(0, LINES_SHOWN)) {
    out.push(row(`WHT line ${w.position}`, whtAboutText(w.category, w.rate, w.amount, w.doubled)))
  }
  if (b.whtPreview && b.whtPreview.lines.length > 0) {
    const unverified = b.whtPreview.verified ? '' : ` ${WHT_UNVERIFIED_NOTE}`
    out.push(row('WHT', `${b.whtPreview.note}${unverified}`))
  }
  if (b.whtPreview?.smallBusinessNote)
    out.push(row('Small business', b.whtPreview.smallBusinessNote))
  if (b.note) out.push(row('Note', b.note))
  return out
}

export const billApprovalPlugin: ApprovalPlugin<BillPayload> = {
  key: BILL_ACTION,
  ownStaleNote: true,
  permission: { module: 'finance', action: 'create' },
  payload: billPayload,
  subject: (p) => ({ type: BILL_TARGET, id: p.billId }),
  async describe(tx, ctx, p) {
    if (!(await billForApproval(tx, ctx, p.billId))) throw notFound()
    const b = await readBill(tx, ctx, p.billId)
    return {
      entityId: b.entityId,
      summary: {
        title: billApprovalTitle(b.number, b.vendor.name),
        recordLabel: b.number,
        recordLink: `/finance/bills/${b.id}`,
        amount: { value: b.total, currency: 'NGN' as const, ngnValue: b.total },
        changes: changesOf(b, p),
        actionLabel: `Approve ${naira(b.total)} bill`,
      },
    }
  },
  excluded: excludedFromBill,
  execute: (tx, ctx, p, meta) => approveBill(tx, ctx, p, meta),
  released: (tx, organizationId, p, ended) => releaseBill(tx, organizationId, p, ended),
  async appliesTo(tx, ctx, subject) {
    if (subject.type !== BILL_TARGET) return { applies: false, entityId: null }
    const b = await billForApproval(tx, ctx, subject.id)
    if (!b) throw notFound()
    return { applies: true, entityId: b.entity_id }
  },
}
