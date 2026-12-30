import {
  creditNoteRef,
  Decimal,
  type PeriodPayment,
  type periodPaymentsInput,
  tinShown,
  type WhtCategory,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { pageOffset, toPage } from '@/lib/paginate'
import { PAYMENT_REVERSE_ACTION, PAYMENT_TARGET } from '../bills/approvals-keys'
import { isLive } from '../bills/scope'
import { COVERED_BY, owedTo, periodBounds, taxCompany } from './scope'

// The payments behind a period (Finance slice 10 plan §5 "Payments behind a period"): live
// payments with WHT owed to the authority, paid on then payment order, each with its WHT lines
// as stored (read over the page, never one query a row), its remittance and credit note, and
// whether a reversal waits. A company's TIN shows in full; a person's only as its last 4, never
// opened (decisions 0041 and 0081).

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>
type Input = z.output<typeof periodPaymentsInput>

type Row = {
  id: string
  paid_on: string
  bill_id: string
  bill_number: string
  vendor_id: string
  vendor_name: string
  payee_kind: 'company' | 'individual'
  payee_has_tax_id: boolean
  payee_tax_id_last4: string | null
  company_tin: string | null
  wht: string
  remittance_id: string | null
  remitted_on: string | null
  reference: string | null
  note_id: string | null
  note_number: number | null
  waiting: boolean
  total: number
}

type LineRow = {
  payment_id: string
  category: WhtCategory
  rate: string
  multiplier: string
  exemption: string | null
  base: string
  amount: string
}

const FILTER = {
  left: sql`and cov.remittance_id is null`,
  remitted: sql`and cov.remittance_id is not null`,
  all: sql``,
} as const

/** `taxes.payments`. NOT_FOUND for a company out of scope. */
export async function periodPayments(ctx: Ctx, input: Input) {
  const tx = ctx.db
  const org = ctx.organizationId
  await taxCompany(tx, ctx, input.entityId, { write: false })
  const { from, to } = periodBounds(input)
  const { limit, offset } = pageOffset(input)
  const result = await tx.execute<Row>(sql`
    select p.id, p.paid_on::text, b.id as bill_id, b.number as bill_number,
      p.vendor_id, c.name as vendor_name, p.payee_kind::text as payee_kind, p.payee_has_tax_id,
      p.payee_tax_id_last4, c.tin as company_tin, p.wht_amount::text as wht,
      cov.remittance_id, cov.remitted_on::text, cov.reference,
      n.id as note_id, n.number as note_number,
      exists (select 1 from approval_requests q
        where q.organization_id = p.organization_id and q.action_key = ${PAYMENT_REVERSE_ACTION}
          and q.subject_type = ${PAYMENT_TARGET} and q.subject_id = p.id
          and q.status = 'pending') as waiting,
      count(*) over ()::int as total
    from bill_payments p
    join vendor_bills b on b.organization_id = p.organization_id and b.id = p.bill_id
    join contacts c on c.organization_id = p.organization_id and c.id = p.vendor_id
    ${COVERED_BY}
    left join wht_credit_notes n on n.organization_id = p.organization_id
      and n.remittance_id = cov.remittance_id and n.payment_id = p.id
    where p.organization_id = ${org} and p.entity_id = ${input.entityId}
      and p.wht_amount > 0 and p.paid_on >= ${from}::date and p.paid_on < ${to}::date
      and ${isLive('p.id')} and ${owedTo(input)} ${FILTER[input.filter]}
    order by p.paid_on, p.id
    limit ${limit} offset ${offset}`)
  const rows = result.rows
  const ids = rows.map((r) => r.id)
  const lines = ids.length
    ? (
        await tx.execute<LineRow>(sql`
          select w.payment_id, w.category::text as category, w.rate::text,
            w.multiplier::text, w.exemption::text as exemption, w.base::text, w.amount::text
          from bill_payment_wht w
          where w.organization_id = ${org}
            and w.payment_id in (${sql.join(
              ids.map((id) => sql`${id}::uuid`),
              sql`, `,
            )})
            and w.amount > 0
          order by w.payment_id, w.position`)
      ).rows
    : []
  const total = rows[0]?.total ?? (await countOf(ctx, input, from, to))
  return toPage(
    rows.map((r) => itemOf(r, lines)),
    input,
    total,
  )
}

/** A page past the end has no rows to carry the count. */
async function countOf(ctx: Ctx, input: Input, from: string, to: string) {
  if (input.page === 1) return 0
  const result = await ctx.db.execute<{ n: number }>(sql`
    select count(*)::int as n from bill_payments p
    ${COVERED_BY}
    where p.organization_id = ${ctx.organizationId} and p.entity_id = ${input.entityId}
      and p.wht_amount > 0 and p.paid_on >= ${from}::date and p.paid_on < ${to}::date
      and ${isLive('p.id')} and ${owedTo(input)} ${FILTER[input.filter]}`)
  return result.rows[0]?.n ?? 0
}

function itemOf(r: Row, lines: readonly LineRow[]): PeriodPayment {
  return {
    paymentId: r.id,
    paidOn: r.paid_on,
    bill: { id: r.bill_id, number: r.bill_number },
    vendor: {
      id: r.vendor_id,
      name: r.vendor_name,
      tin: tinShown({
        kind: r.payee_kind,
        hasTaxId: r.payee_has_tax_id,
        companyTin: r.company_tin,
        last4: r.payee_tax_id_last4,
      }),
    },
    lines: lines
      .filter((l) => l.payment_id === r.id)
      .map((l) => ({
        category: l.category,
        rate: new Decimal(l.rate).times(l.multiplier).toFixed(4),
        doubled: l.exemption === null && new Decimal(l.multiplier).eq(2),
        base: l.base,
        amount: l.amount,
      })),
    wht: r.wht,
    remittance:
      r.remittance_id && r.remitted_on && r.reference
        ? { id: r.remittance_id, paidOn: r.remitted_on, reference: r.reference }
        : null,
    creditNote:
      r.note_id && r.note_number !== null
        ? { id: r.note_id, number: creditNoteRef(Number(r.note_number)), cancelled: false }
        : null,
    reversalWaiting: r.waiting,
  }
}
