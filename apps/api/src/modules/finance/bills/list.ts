import {
  type BillChip,
  type BillList,
  type BillRow,
  billDueWords,
  isBillOverdue,
  type listBillsInput,
  toMoneyString,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { pageOffset, toPage } from '@/lib/paginate'
import { BILL_TARGET, BILL_VOID_ACTION } from './approvals-keys'
import { waitingSteps } from './requests'
import { inCompanies, isLive } from './scope'

// `bills.list` (plan §5 "Lists"): the caller's companies, narrowed by the location switcher
// (decision 0014), a chip, a vendor, a project and a bill or invoice number. To pay runs by due
// date; the others newest first. Due words with Lagos today.

type Input = z.output<typeof listBillsInput>

const CHIP_STATUSES: Readonly<Record<BillChip, readonly string[] | null>> = {
  to_pay: ['approved', 'part_paid'],
  waiting: ['waiting'],
  drafts: ['draft'],
  paid: ['paid'],
  all: null,
}

type Row = {
  id: string
  number: string
  entity_id: string
  company_name: string
  vendor_id: string
  vendor_name: string
  invoice_number: string
  invoice_date: string
  bill_date: string
  due_date: string
  total: string
  status: BillRow['status']
  po_reference: string | null
  approval_request_id: string | null
  void_waiting: boolean
  outstanding: string
}

function filters(ctx: Pick<ServiceContext, 'organizationId' | 'member'>, input: Input): SQL {
  const parts: SQL[] = [
    sql`b.organization_id = ${ctx.organizationId}`,
    inCompanies(ctx.member, sql`b.entity_id`),
  ]
  if (input.entityId) parts.push(sql`b.entity_id = ${input.entityId}`)
  const statuses = CHIP_STATUSES[input.chip]
  if (statuses) {
    parts.push(
      sql`b.status::text in (${sql.join(
        statuses.map((s) => sql`${s}`),
        sql`, `,
      )})`,
    )
  }
  if (input.vendorId) parts.push(sql`b.vendor_id = ${input.vendorId}`)
  if (input.projectId) {
    parts.push(sql`exists (select 1 from vendor_bill_lines l
      where l.organization_id = b.organization_id and l.bill_id = b.id
        and l.project_id = ${input.projectId})`)
  }
  if (input.search) {
    const like = `%${input.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
    parts.push(sql`(b.number ilike ${like} or b.invoice_number ilike ${like})`)
  }
  return sql.join(parts, sql` and `)
}

export async function listBills(
  ctx: Pick<ServiceContext, 'db' | 'organizationId' | 'member'>,
  input: Input,
  today: string,
): Promise<BillList> {
  const where = filters(ctx, input)
  const order =
    input.chip === 'to_pay'
      ? sql`b.due_date, b.entity_id, b.number`
      : sql`b.created_at desc, b.id desc`
  const { limit, offset } = pageOffset(input)
  const rows = await ctx.db.execute<Row>(sql`
    select b.id, b.number, b.entity_id, e.name as company_name, b.vendor_id,
      c.name as vendor_name, b.invoice_number, b.invoice_date::text, b.bill_date::text,
      b.due_date::text, b.total::text, b.status::text as status, o.reference as po_reference,
      b.approval_request_id,
      (b.status::text = 'approved' and exists (select 1 from approval_requests q
        where q.organization_id = b.organization_id and q.action_key = ${BILL_VOID_ACTION}
          and q.subject_type = ${BILL_TARGET} and q.subject_id = b.id
          and q.status = 'pending')) as void_waiting,
      (b.total - coalesce((select sum(p.settled) from bill_payments p
        where p.organization_id = b.organization_id and p.bill_id = b.id
          and ${isLive('p.id')}), 0))::text
        as outstanding
    from vendor_bills b
    join entities e on e.organization_id = b.organization_id and e.id = b.entity_id
    join contacts c on c.organization_id = b.organization_id and c.id = b.vendor_id
    left join purchase_orders o on o.organization_id = b.organization_id
      and o.id = b.purchase_order_id
    where ${where}
    order by ${order}
    limit ${limit} offset ${offset}
  `)
  const counted = await ctx.db.execute<{ n: number }>(sql`
    select count(*)::int as n from vendor_bills b where ${where}
  `)
  const waiting = rows.rows.flatMap((r) =>
    r.status === 'waiting' && r.approval_request_id ? [r.approval_request_id] : [],
  )
  const steps = await waitingSteps(ctx.db, ctx.organizationId, waiting)
  const items = rows.rows.map(
    (r): BillRow => ({
      id: r.id,
      number: r.number,
      entityId: r.entity_id,
      companyName: r.company_name,
      vendor: { id: r.vendor_id, name: r.vendor_name },
      invoiceNumber: r.invoice_number,
      invoiceDate: r.invoice_date,
      billDate: r.bill_date,
      dueDate: r.due_date,
      dueWords: billDueWords(r.due_date, today),
      overdue:
        (r.status === 'approved' || r.status === 'part_paid') && isBillOverdue(r.due_date, today),
      total: r.total,
      status: r.status,
      purchaseOrder: r.po_reference,
      waitingFor:
        r.status === 'waiting' && r.approval_request_id
          ? (steps.get(r.approval_request_id) ?? null)
          : null,
      voidWaiting: r.void_waiting === true,
      outstanding: toMoneyString(r.outstanding),
    }),
  )
  return toPage(items, input, counted.rows[0]?.n ?? 0)
}
