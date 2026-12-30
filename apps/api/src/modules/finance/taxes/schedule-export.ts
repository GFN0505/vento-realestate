import {
  creditNoteRef,
  Decimal,
  type exportScheduleInput,
  periodLabel,
  tinShown,
  tooManyLinesToExportMessage,
  WHT_CATEGORY_LABELS,
  WHT_SCHEDULE_MAX_LINES,
  type WhtCategory,
  whtAuthorityLabel,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { consistentRead } from '@/db/consistent-read'
import { badRequest } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { type CsvCell, csvNumber, toCsvFile } from '@/modules/ledger/seam'
import { isLive } from '../bills/scope'
import { COVERED_BY, owedTo, type PeriodKey, periodBounds, taxCompany } from './scope'

// The WHT schedule of one company, authority and month as CSV (Finance slice 10 plan §5
// "Export", owner Q4), in the trial balance's pattern: a header block (company, its TIN, the
// authority, the period, the day generated), then one row per WHT line with an amount on the
// period's live payments, paid on then payment order. Plain numbers; a person's TIN only as its
// last 4 (decisions 0041, 0081). Up to 50,000 lines, the count in the refusal. Audited with the
// period and the row count, never an amount or a TIN.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'user'>
type Input = z.output<typeof exportScheduleInput>

type Row = {
  paid_on: string
  vendor_name: string
  payee_kind: 'company' | 'individual'
  payee_has_tax_id: boolean
  payee_tax_id_last4: string | null
  company_tin: string | null
  bill_number: string
  invoice_number: string | null
  category: WhtCategory
  rate: string
  multiplier: string
  base: string
  amount: string
  remitted_on: string | null
  reference: string | null
  note_number: number | null
}

const HEADERS = [
  'Vendor',
  'Vendor TIN',
  'Payment date',
  'Bill',
  'Invoice',
  'Category',
  'Base',
  'Rate %',
  'WHT',
  'Remitted on',
  'Reference',
  'Credit note',
] as const

function linesOf(org: string, key: PeriodKey, limit: number | null) {
  const { from, to } = periodBounds(key)
  return sql`
    from bill_payments p
    join bill_payment_wht w on w.organization_id = p.organization_id and w.payment_id = p.id
    join vendor_bills b on b.organization_id = p.organization_id and b.id = p.bill_id
    join contacts c on c.organization_id = p.organization_id and c.id = p.vendor_id
    ${COVERED_BY}
    left join wht_credit_notes n on n.organization_id = p.organization_id
      and n.remittance_id = cov.remittance_id and n.payment_id = p.id
    where p.organization_id = ${org} and p.entity_id = ${key.entityId}
      and p.wht_amount > 0 and p.paid_on >= ${from}::date and p.paid_on < ${to}::date
      and w.amount > 0 and ${isLive('p.id')} and ${owedTo(key)}
    ${limit === null ? sql`` : sql`order by p.paid_on, p.id, w.position limit ${limit}`}`
}

async function readSchedule(tx: DbOrTx, ctx: Ctx, input: Input) {
  const company = await taxCompany(tx, ctx, input.entityId, { write: false })
  const counted = await tx.execute<{ n: number }>(
    sql`select count(*)::int as n ${linesOf(ctx.organizationId, input, null)}`,
  )
  const count = counted.rows[0]?.n ?? 0
  if (count > WHT_SCHEDULE_MAX_LINES) {
    throw badRequest('too_many_lines', tooManyLinesToExportMessage(count.toLocaleString('en-NG')))
  }
  const tin = await tx.execute<{ tin: string | null }>(sql`
    select tin from entities where organization_id = ${ctx.organizationId} and id = ${company.id}`)
  const lines = await tx.execute<Row>(sql`
    select p.paid_on::text, c.name as vendor_name, p.payee_kind::text as payee_kind,
      p.payee_has_tax_id, p.payee_tax_id_last4, c.tin as company_tin, b.number as bill_number,
      b.invoice_number, w.category::text as category, w.rate::text, w.multiplier::text,
      w.base::text, w.amount::text, cov.remitted_on::text, cov.reference,
      n.number as note_number
    ${linesOf(ctx.organizationId, input, WHT_SCHEDULE_MAX_LINES)}`)
  return { company, companyTin: tin.rows[0]?.tin ?? null, rows: lines.rows }
}

const cellsOf = (r: Row): CsvCell[] => [
  r.vendor_name,
  tinShown({
    kind: r.payee_kind,
    hasTaxId: r.payee_has_tax_id,
    companyTin: r.company_tin,
    last4: r.payee_tax_id_last4,
  }),
  r.paid_on,
  r.bill_number,
  r.invoice_number,
  WHT_CATEGORY_LABELS[r.category],
  csvNumber(r.base),
  // The rate actually kept back, as a percentage ("4.00" when doubled without a TIN).
  csvNumber(new Decimal(r.rate).times(r.multiplier).toFixed(2)),
  csvNumber(r.amount),
  r.remitted_on,
  r.reference,
  r.note_number === null ? null : creditNoteRef(Number(r.note_number)),
]

/** `taxes.exportSchedule`. NOT_FOUND for a company out of scope. */
export async function exportSchedule(ctx: Ctx, input: Input, today: string): Promise<File> {
  const read = await consistentRead(ctx.db, (tx) => readSchedule(tx, ctx, input))
  const authority = whtAuthorityLabel(input.authority, input.state)
  const period = periodLabel(`${input.month}-01`)
  const rows: CsvCell[][] = [
    ['Company', read.company.name],
    ['Company TIN', read.companyTin],
    ['Authority', authority],
    ['Period', period],
    ['Generated', today],
    [],
    [...HEADERS],
    ...read.rows.map(cellsOf),
  ]
  await recordAudit(ctx.db, {
    organizationId: ctx.organizationId,
    action: 'finance.wht.schedule_exported',
    actor: actorOf(ctx),
    target: { type: 'entity', id: read.company.id, label: read.company.name },
    metadata: {
      count: read.rows.length,
      month: input.month,
      authority: input.authority,
      state: input.state,
    },
  })
  // A slug in the file name: "akwa-ibom", never "akwa ibom".
  const slug = (v: string) =>
    v
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
  const who = input.authority === 'state' ? slug(input.state ?? 'state') : 'nrs'
  return toCsvFile(rows, `wht-schedule-${who}-${input.month}.csv`)
}
