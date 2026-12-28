import {
  type ApprovalChange,
  BILL_CHANGER_EXCLUDED,
  BILL_MAKER_EXCLUDED,
  billApprovalTitle,
  dueDateText,
  moneyText,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { ApprovalPlugin } from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import type { ApprovalExclusion } from '@/db/schema'
import { notFound } from '@/lib/errors'
import { inCompanies } from './scope'

// `finance.bill.approve` (Finance slice 8 plan §5 "Approval plug-in", rule 11). PR 1 registers
// the action so its default rule, the rules page and the preview know it; nothing sends a bill
// for approval until PR 2's `bills.send`, which also brings the full describe (each line, the
// match, VAT treatment, the WHT preview) and `approveBill` as execute.

export const BILL_ACTION = 'finance.bill.approve' as const
export const BILL_TARGET = 'vendor_bill'

export const billPayload = z.strictObject({
  billId: z.uuid(),
  version: z.number().int().min(1),
})
export type BillPayload = z.infer<typeof billPayload>

type BillForApproval = {
  id: string
  number: string
  entity_id: string
  company_name: string
  vendor_name: string
  invoice_number: string
  bill_date: string
  total: string
  created_by_user_id: string
}

/** The bill in the caller's companies; null outside them or the organization. */
async function billForApproval(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  billId: string,
): Promise<BillForApproval | null> {
  const result = await tx.execute<BillForApproval>(sql`
    select b.id, b.number, b.entity_id, e.name as company_name, c.name as vendor_name,
      b.invoice_number, b.bill_date::text, b.total::text, b.created_by_user_id
    from vendor_bills b
    join entities e on e.organization_id = b.organization_id and e.id = b.entity_id
    join contacts c on c.organization_id = b.organization_id and c.id = b.vendor_id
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

export const billApprovalPlugin: ApprovalPlugin<BillPayload> = {
  key: BILL_ACTION,
  permission: { module: 'finance', action: 'create' },
  payload: billPayload,
  subject: (p) => ({ type: BILL_TARGET, id: p.billId }),
  async describe(tx, ctx, p) {
    const b = await billForApproval(tx, ctx, p.billId)
    if (!b) throw notFound()
    // TODO(slice 8 PR 2): each line, the PO match, VAT treatment and the WHT preview.
    const changes: ApprovalChange[] = [
      { field: 'Company', before: null, after: b.company_name },
      { field: 'Vendor', before: null, after: b.vendor_name },
      { field: 'Invoice', before: null, after: b.invoice_number },
      { field: 'Bill date', before: null, after: dueDateText(b.bill_date) },
      { field: 'Total', before: null, after: moneyText(b.total, 'NGN') },
    ]
    return {
      entityId: b.entity_id,
      summary: {
        title: billApprovalTitle(b.number, b.vendor_name),
        recordLabel: b.number,
        recordLink: `/finance/bills/${b.id}`,
        amount: { value: b.total, currency: 'NGN' as const, ngnValue: b.total },
        changes,
        actionLabel: `Approve ${moneyText(b.total, 'NGN')} bill`,
      },
    }
  },
  excluded: excludedFromBill,
  execute() {
    // TODO(slice 8 PR 2): approveBill. Nothing can request this action before bills.send ships,
    // so an execute here means a request made by hand: refuse it as if the bill were gone.
    throw notFound()
  },
  async appliesTo(tx, ctx, subject) {
    if (subject.type !== BILL_TARGET) return { applies: false, entityId: null }
    const b = await billForApproval(tx, ctx, subject.id)
    if (!b) throw notFound()
    return { applies: true, entityId: b.entity_id }
  },
}
