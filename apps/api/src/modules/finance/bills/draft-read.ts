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
import { oldBooksLeft } from './old-books'
import { poDeliveries, poHead, unbilledOf } from './unbilled'
import { vendorTaxSummaryOf } from './vendor-tax'

// New bill's one read (plan §4 `billDraft`): the company's books, the vendor's tax summary, the
// vendor's billable POs in the company, the picked PO's unbilled goods, the VAT rule today, the
// starting dates and what is left to bill from the old books (the company's 2110, 0080).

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
  // The rule on the bill date the form has typed, so its live VAT is what saving would work out.
  const rule = vendor?.vatRegistered
    ? await findRuleOn(tx, 'vat.standard_rate', input.billDate ?? today)
    : null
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
    oldBooksBalance: Decimal.max(
      await oldBooksLeft(tx, org, company.id, await ownDraft(tx, org, company.id, input.billId)),
      0,
    ).toFixed(2),
  }
}

/** The edited bill, when it's a draft of this company: only then are its own lines left out. */
async function ownDraft(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
  billId: string | undefined,
): Promise<string | null> {
  if (!billId) return null
  const result = await tx.execute<{ id: string }>(sql`
    select id from vendor_bills where organization_id = ${organizationId}
      and entity_id = ${entityId} and id = ${billId} and status = 'draft'`)
  return result.rows[0]?.id ?? null
}
