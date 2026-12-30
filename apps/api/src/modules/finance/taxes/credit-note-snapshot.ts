import {
  CREDIT_NOTE_SNAPSHOT_VERSION,
  type CreditNoteSnapshot,
  creditNoteBillDescription,
  creditNoteRef,
  creditNoteSnapshot,
  Decimal,
  monthKeyOf,
  type NigerianState,
  periodLabel,
  tinShown,
  toMoneyString,
  type WhtCategory,
  whtAuthorityLabel,
  whtAuthorityName,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { brandFor } from '@/modules/branding/brand-for'

// A credit note's snapshot (Finance slice 10 plan §5; decisions 0037, 0045 and 0085), built in
// the remittance's transaction from what is stored then: the company and its brand, the vendor as
// the payment froze it (a person's tax ID as its last 4 only, 0041 and 0081), the bill, the
// payment and its WHT per category and rate, and the remittance's authority, day and reference.
// Two reads over the remittance's items, never one per payment.

export type RemittanceHead = {
  id: string
  entityId: string
  authority: 'nrs' | 'state'
  state: NigerianState | null
  periodMonth: string
  paidOn: string
  reference: string
  preparedBy: string
}

type PaymentFacts = {
  payment_id: string
  paid_on: string
  settled: string
  payee_kind: 'company' | 'individual'
  payee_has_tax_id: boolean
  payee_tax_id_last4: string | null
  vendor_name: string
  company_tin: string | null
  bill_number: string
  invoice_number: string
  po_reference: string | null
  first_line: string | null
  more_lines: number
}

type LineFacts = {
  payment_id: string
  category: WhtCategory
  rate: string
  multiplier: string
  exemption: string | null
  base: string
  amount: string
}

async function paymentFacts(tx: DbOrTx, org: string, remittanceId: string) {
  const result = await tx.execute<PaymentFacts>(sql`
    select p.id as payment_id, p.paid_on::text, p.settled::text, p.payee_kind::text as payee_kind,
      p.payee_has_tax_id, p.payee_tax_id_last4, c.name as vendor_name, c.tin as company_tin,
      b.number as bill_number, b.invoice_number, o.reference as po_reference,
      fl.description as first_line, greatest(fl.lines - 1, 0)::int as more_lines
    from wht_remittance_items i
    join bill_payments p on p.organization_id = i.organization_id and p.id = i.payment_id
    join contacts c on c.organization_id = p.organization_id and c.id = p.vendor_id
    join vendor_bills b on b.organization_id = p.organization_id and b.id = p.bill_id
    left join purchase_orders o on o.organization_id = b.organization_id
      and o.id = b.purchase_order_id
    left join lateral (
      select (array_agg(l.description order by l.position))[1] as description,
        count(*)::int as lines
      from vendor_bill_lines l
      where l.organization_id = b.organization_id and l.bill_id = b.id
    ) fl on true
    where i.organization_id = ${org} and i.remittance_id = ${remittanceId}`)
  return new Map(result.rows.map((r) => [r.payment_id, r]))
}

async function lineFacts(tx: DbOrTx, org: string, remittanceId: string) {
  const result = await tx.execute<LineFacts>(sql`
    select w.payment_id, w.category::text as category, w.rate::text, w.multiplier::text,
      w.exemption::text as exemption, w.base::text, w.amount::text
    from wht_remittance_items i
    join bill_payment_wht w on w.organization_id = i.organization_id
      and w.payment_id = i.payment_id
    where i.organization_id = ${org} and i.remittance_id = ${remittanceId} and w.amount > 0
    order by w.payment_id, w.position`)
  const byPayment = new Map<string, LineFacts[]>()
  for (const l of result.rows) {
    byPayment.set(l.payment_id, [...(byPayment.get(l.payment_id) ?? []), l])
  }
  return byPayment
}

/** One row per category and rate applied, as the credit note prints them. */
function linesOf(rows: readonly LineFacts[]): CreditNoteSnapshot['lines'] {
  const grouped = new Map<string, CreditNoteSnapshot['lines'][number]>()
  for (const l of rows) {
    const rate = new Decimal(l.rate).times(l.multiplier).toFixed(4)
    const doubled = l.exemption === null && new Decimal(l.multiplier).eq(2)
    const key = `${l.category}:${rate}:${doubled}`
    const g = grouped.get(key)
    grouped.set(key, {
      category: l.category,
      rate,
      doubled,
      base: toMoneyString(new Decimal(g?.base ?? 0).plus(l.base)),
      amount: toMoneyString(new Decimal(g?.amount ?? 0).plus(l.amount)),
    })
  }
  return [...grouped.values()]
}

async function companyOf(tx: DbOrTx, org: string, entityId: string) {
  const result = await tx.execute<{ name: string; rc_number: string | null; tin: string | null }>(
    sql`select name, rc_number, tin from entities
      where organization_id = ${org} and id = ${entityId}`,
  )
  const row = result.rows[0]
  if (!row) throw new Error('taxes: the remittance has no company')
  return { name: row.name, rcNumber: row.rc_number, tin: row.tin }
}

/**
 * The snapshots for the remittance's items, in `order` (paid on then payment), numbered from
 * `first`. Each is checked against the shared schema before it is stored.
 */
export async function creditNoteSnapshots(
  tx: DbOrTx,
  org: string,
  r: RemittanceHead,
  order: readonly string[],
  first: number,
): Promise<Map<string, CreditNoteSnapshot>> {
  const [payments, lines, company, brand] = [
    await paymentFacts(tx, org, r.id),
    await lineFacts(tx, org, r.id),
    await companyOf(tx, org, r.entityId),
    await brandFor(tx, org, r.entityId),
  ]
  const authority = {
    kind: r.authority,
    state: r.state,
    name: whtAuthorityName(r.authority, r.state),
    label: whtAuthorityLabel(r.authority, r.state),
  }
  const shared = {
    version: CREDIT_NOTE_SNAPSHOT_VERSION,
    issuedOn: r.paidOn,
    brand: {
      primary: brand.colours.primary,
      onPrimary: brand.colours.onPrimary,
      accent: brand.colours.accent,
      logoFileId: brand.logoFileId,
      tagline: brand.tagline,
      contact: brand.contact
        ? {
            phone: brand.contact.phone,
            email: brand.contact.email,
            address: brand.contact.address,
            website: brand.contact.website,
          }
        : null,
    },
    company: { ...company, address: brand.contact?.address ?? null },
    period: { month: monthKeyOf(r.periodMonth), label: periodLabel(r.periodMonth) },
    authority,
    remittedOn: r.paidOn,
    reference: r.reference,
    preparedBy: r.preparedBy,
  } as const
  const out = new Map<string, CreditNoteSnapshot>()
  order.forEach((paymentId, i) => {
    const p = payments.get(paymentId)
    const own = lines.get(paymentId) ?? []
    if (!p || own.length === 0) throw new Error('taxes: a covered payment has no WHT')
    const printed = linesOf(own)
    out.set(
      paymentId,
      creditNoteSnapshot.parse({
        ...shared,
        number: creditNoteRef(first + i),
        vendor: {
          name: p.vendor_name,
          kind: p.payee_kind,
          tin: tinShown({
            kind: p.payee_kind,
            hasTaxId: p.payee_has_tax_id,
            companyTin: p.company_tin,
            last4: p.payee_tax_id_last4,
          }),
        },
        bill: {
          number: p.bill_number,
          invoiceNumber: p.invoice_number,
          purchaseOrders: p.po_reference ? [p.po_reference] : [],
          description: creditNoteBillDescription(p.first_line ?? '', p.more_lines),
        },
        payment: { paidOn: p.paid_on, settled: p.settled },
        lines: printed,
        totalBase: toMoneyString(printed.reduce((s, l) => s.plus(l.base), new Decimal(0))),
        totalWht: toMoneyString(printed.reduce((s, l) => s.plus(l.amount), new Decimal(0))),
      }),
    )
  })
  return out
}
