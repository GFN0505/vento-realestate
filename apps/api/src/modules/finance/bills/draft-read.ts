import {
  addDays,
  BILL_DUE_DAYS,
  type BillablePo,
  type BillDraft,
  type BillDraftInput,
  Decimal,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { notFound } from '@/lib/errors'
import { booksStatus, companyInScope, firstOpenDay, readBooks } from '@/modules/ledger/seam'
import { findRuleOn } from '@/platform/statutory'
import { poDeliveries, poHead, unbilledOf } from './unbilled'
import { vendorTaxSummaryOf } from './vendor-tax'

// New bill's one read (plan §4 `billDraft`): the company's books, the vendor's tax summary, the
// vendor's billable POs in the company, the picked PO's unbilled goods, the VAT rule today, the
// starting dates and the vendor's balance on Accrued expenses (Invoice from the old books).

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>

/** The vendor's POs in the company that still have goods received and not billed. */
async function billablePos(
  tx: DbOrTx,
  org: string,
  entityId: string,
  vendorId: string,
): Promise<BillablePo[]> {
  const result = await tx.execute<{
    id: string
    reference: string
    project_name: string
    received: string
    taken: string
    units: string[]
  }>(sql`
    with delivered as (
      select gl.purchase_order_id, gl.id, gl.quantity_accepted
      from goods_receipt_lines gl
      join goods_receipts g on g.organization_id = gl.organization_id and g.id = gl.receipt_id
      where gl.organization_id = ${org} and g.entity_id = ${entityId}
        and g.vendor_id = ${vendorId} and g.reversed_at is null
    ),
    taken as (
      select t.goods_receipt_line_id, sum(t.quantity) as quantity
      from vendor_bill_receipt_lines t
      join vendor_bills v on v.organization_id = t.organization_id and v.id = t.bill_id
      where t.organization_id = ${org} and t.entity_id = ${entityId}
        and v.status::text <> 'void'
      group by t.goods_receipt_line_id
    )
    select o.id, o.reference, p.name as project_name,
      sum(d.quantity_accepted)::text as received,
      coalesce(sum(tk.quantity), 0)::text as taken,
      array(select distinct l.unit from purchase_order_lines l
        where l.organization_id = o.organization_id and l.purchase_order_id = o.id) as units
    from purchase_orders o
    join projects p on p.organization_id = o.organization_id and p.id = o.project_id
    join delivered d on d.purchase_order_id = o.id
    left join taken tk on tk.goods_receipt_line_id = d.id
    where o.organization_id = ${org} and o.entity_id = ${entityId} and o.vendor_id = ${vendorId}
      and o.status::text not in ('draft', 'cancelled')
    group by o.id, p.name
    having sum(d.quantity_accepted) > coalesce(sum(tk.quantity), 0)
    order by o.reference
    limit 50
  `)
  return result.rows.map((r) => ({
    id: r.id,
    reference: r.reference,
    projectName: r.project_name,
    available: new Decimal(r.received).minus(r.taken).toFixed(3),
    received: new Decimal(r.received).toFixed(3),
    unit: r.units.length === 1 ? (r.units[0] ?? null) : null,
  }))
}

/** The vendor's credit balance on the `accrued_expenses` account in the company, or null. */
async function oldBooksBalance(
  tx: DbOrTx,
  org: string,
  entityId: string,
  vendorId: string,
): Promise<string | null> {
  const result = await tx.execute<{ balance: string | null }>(sql`
    select coalesce(sum(l.credit - l.debit), 0)::text as balance
    from ledger_posting_roles r
    join journal_lines l on l.organization_id = r.organization_id and l.account_id = r.account_id
    where r.organization_id = ${org} and r.role::text = 'accrued_expenses'
      and l.entity_id = ${entityId} and l.contact_id = ${vendorId}
  `)
  const balance = result.rows[0]?.balance
  return balance ? new Decimal(balance).toFixed(2) : null
}

/** `bills.draft`: NOT_FOUND for a PO or vendor outside the organization or the caller's companies. */
export async function readBillDraft(
  ctx: Ctx,
  input: BillDraftInput,
  today: string,
): Promise<BillDraft> {
  const tx = ctx.db
  const org = ctx.organizationId
  const po = input.purchaseOrderId ? await poHead(tx, ctx, input.purchaseOrderId) : null
  if (input.purchaseOrderId && !po) throw notFound()
  const entityId = po?.entityId ?? input.entityId
  if (!entityId) throw notFound()
  if (po && input.vendorId && input.vendorId !== po.vendorId) throw notFound()
  const company = await companyInScope(tx, ctx, entityId)
  const vendorId = po?.vendorId ?? input.vendorId ?? null
  const vendor = vendorId ? await vendorTaxSummaryOf(tx, org, vendorId) : null
  if (vendorId && !vendor) throw notFound()
  const books = await readBooks(tx, org, company.id, { lock: false })
  const status = await booksStatus(tx, org, company)
  const rule = vendor?.vatRegistered ? await findRuleOn(tx, 'vat.standard_rate', today) : null
  return {
    entityId: company.id,
    companyName: company.name,
    books: status.state,
    ledgerStartOn: books?.ledgerStartOn ?? null,
    lockedThrough: books?.lockedThrough ?? null,
    firstOpenDay: books?.startedAt ? firstOpenDay(books, today) : null,
    vendor,
    purchaseOrders: vendor ? await billablePos(tx, org, company.id, vendor.id) : [],
    purchaseOrder: po ? await unbilledOf(tx, org, po, await poDeliveries(tx, org, po.id)) : null,
    vatRule: rule
      ? { rate: rule.value, source: rule.source, verified: rule.verifiedAt !== null }
      : null,
    billDate: today,
    dueDate: addDays(today, BILL_DUE_DAYS),
    oldBooksBalance: vendor ? await oldBooksBalance(tx, org, company.id, vendor.id) : null,
  }
}
