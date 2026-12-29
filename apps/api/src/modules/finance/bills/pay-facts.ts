import {
  type BillStatus,
  companyTinLast4,
  type NigerianState,
  type WhtCategory,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { inCompanies, isLive } from './scope'

// What a payment reads (Finance slice 9 plan §5 "Payee and payer facts"): the bill in the caller's
// companies, its lines with what earlier live payments based on each, the vendor's tax facts and
// the paying company's small-company setting, and the month's earlier bases to the vendor. `pay`
// takes its locks first and passes `lock`; the sheet's reads take none. A tax ID is never opened
// or returned whole: a company's TIN gives its last 4, a person's sealed number its stored last 4
// (decisions 0041 and 0081).

type Ctx = Pick<ServiceContext, 'organizationId' | 'member'>

export type PayBill = {
  id: string
  number: string
  entityId: string
  companyName: string
  vendorId: string
  vendorName: string
  status: BillStatus
  version: number
  total: string
  billDate: string
  /** Σ settled on live payments. */
  paid: string
}

/** The bill in the caller's companies, or null; FOR UPDATE of the bill with `lock`. */
export async function readPayBill(
  tx: DbOrTx,
  ctx: Ctx,
  billId: string,
  lock = false,
): Promise<PayBill | null> {
  const result = await tx.execute<{
    id: string
    number: string
    entity_id: string
    company_name: string
    vendor_id: string
    vendor_name: string
    status: BillStatus
    version: number
    total: string
    bill_date: string
  }>(sql`
    select b.id, b.number, b.entity_id, e.name as company_name, b.vendor_id,
      c.name as vendor_name, b.status::text as status, b.version, b.total::text,
      b.bill_date::text
    from vendor_bills b
    join entities e on e.organization_id = b.organization_id and e.id = b.entity_id
    join contacts c on c.organization_id = b.organization_id and c.id = b.vendor_id
    where b.organization_id = ${ctx.organizationId} and b.id = ${billId}
      and ${inCompanies(ctx.member, sql`b.entity_id`)}
    ${lock ? sql`for update of b` : sql``}
  `)
  const r = result.rows[0]
  if (!r) return null
  return {
    id: r.id,
    number: r.number,
    entityId: r.entity_id,
    companyName: r.company_name,
    vendorId: r.vendor_id,
    vendorName: r.vendor_name,
    status: r.status,
    version: r.version,
    total: r.total,
    billDate: r.bill_date,
    paid: await paidOn(tx, ctx.organizationId, r.id),
  }
}

/** Σ settled on the bill's live payments (reversed ones left out, decision 0084). */
export async function paidOn(tx: DbOrTx, organizationId: string, billId: string) {
  const result = await tx.execute<{ paid: string }>(sql`
    select coalesce(sum(p.settled), 0)::text as paid from bill_payments p
    where p.organization_id = ${organizationId} and p.bill_id = ${billId} and ${isLive('p.id')}`)
  return result.rows[0]?.paid ?? '0'
}

export type WhtBillLine = {
  id: string
  position: number
  description: string
  category: WhtCategory
  /** Before VAT. */
  amount: string
  basesBefore: string
}

export async function whtBillLines(
  tx: DbOrTx,
  organizationId: string,
  billId: string,
): Promise<WhtBillLine[]> {
  const result = await tx.execute<{
    id: string
    position: number
    description: string
    category: WhtCategory
    amount: string
    bases_before: string
  }>(sql`
    select l.id, l.position, l.description, l.wht_category::text as category, l.amount::text,
      coalesce((select sum(w.base) from bill_payment_wht w
        where w.organization_id = l.organization_id and w.bill_line_id = l.id
          and ${isLive('w.payment_id')}), 0)::text
        as bases_before
    from vendor_bill_lines l
    where l.organization_id = ${organizationId} and l.bill_id = ${billId}
    order by l.position`)
  return result.rows.map((r) => ({
    id: r.id,
    position: r.position,
    description: r.description,
    category: r.category,
    amount: r.amount,
    basesBefore: r.bases_before,
  }))
}

export type Payee = {
  name: string
  kind: 'company' | 'individual'
  resident: boolean
  state: NigerianState | null
  hasTaxId: boolean
  /** Last 4 only, when it is four digits. */
  last4: string | null
  /**
   * A company that had declared itself small on or before the paid-on day (decision 0083 (b)):
   * a declaration made later never reaches back, and a person is never a small company.
   */
  smallDeclared: boolean
}

/** The vendor's tax facts on `paidOn`; FOR SHARE of its contact and profile with `lock`. */
export async function readPayee(
  tx: DbOrTx,
  organizationId: string,
  vendorId: string,
  paidOn: string,
  lock = false,
): Promise<Payee | null> {
  const result = await tx.execute<{
    name: string
    kind: 'company' | 'individual'
    tin: string | null
    resident: boolean
    state: NigerianState | null
    small: boolean
    form: string | null
    last4: string | null
  }>(sql`
    select c.name, c.kind::text as kind, c.tin, v.tax_resident as resident, v.tax_state as state,
      (v.small_business and v.small_company_declared_on <= ${paidOn}::date) as small,
      v.tax_id_form::text as form, v.tax_id_last4 as last4
    from vendor_profiles v
    join contacts c on c.organization_id = v.organization_id and c.id = v.contact_id
    where v.organization_id = ${organizationId} and v.contact_id = ${vendorId}
    ${lock ? sql`for share of c, v` : sql``}`)
  const r = result.rows[0]
  if (!r) return null
  const tin = r.tin?.trim() ?? ''
  const hasTaxId = r.kind === 'company' ? tin !== '' : r.form !== null
  const last4 = r.kind === 'company' ? companyTinLast4(tin) : r.last4
  return {
    name: r.name,
    kind: r.kind,
    resident: r.resident,
    state: r.state,
    hasTaxId,
    last4: hasTaxId && last4 && /^[0-9]{4}$/.test(last4) ? last4 : null,
    smallDeclared: r.kind === 'company' && r.small,
  }
}

/** The paying company's *Small company for WHT* (decision 0083). */
export async function payerIsSmall(tx: DbOrTx, organizationId: string, entityId: string) {
  const result = await tx.execute<{ small: boolean }>(sql`
    select wht_small_company as small from books_settings
    where organization_id = ${organizationId} and entity_id = ${entityId}`)
  return result.rows[0]?.small === true
}

/** This company's earlier live WHT bases to the vendor with a paid-on day in that month (Q4). */
export async function monthBefore(
  tx: DbOrTx,
  organizationId: string,
  p: { entityId: string; vendorId: string; paidOn: string },
): Promise<string> {
  const result = await tx.execute<{ sum: string }>(sql`
    select coalesce(sum(w.base), 0)::text as sum
    from bill_payments p
    join bill_payment_wht w on w.organization_id = p.organization_id and w.payment_id = p.id
    where p.organization_id = ${organizationId} and p.entity_id = ${p.entityId}
      and p.vendor_id = ${p.vendorId} and ${isLive('p.id')}
      and p.paid_on >= date_trunc('month', ${p.paidOn}::date)::date
      and p.paid_on < (date_trunc('month', ${p.paidOn}::date) + interval '1 month')::date`)
  return result.rows[0]?.sum ?? '0'
}
