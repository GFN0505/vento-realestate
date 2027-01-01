import {
  type Currency,
  type listPaidTwiceInput,
  type PaidTwiceList,
  type PaidTwiceOutcome,
  type PaidTwiceRow,
  type PaidTwiceStatus,
  receiptRef,
  subscriptionRef,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { notFound } from '@/lib/errors'
import { pageOffset, toPage } from '@/lib/paginate'
import { noticeScopeSql } from '../transfer-notices/scope'

// `payments.paidTwiceChecks` (plan §7, for B4's list, the sale page and Finance's home): the
// checks in the member's companies. Company money, as Transfers to check: a member limited to
// projects sees none, and a check outside the member's companies or organization is NOT_FOUND.
// Each side's day is when its money arrived (Paystack's paid day, else the receipt's).
// Open oldest first; checked newest checked first. Two queries a page.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>

type Row = {
  id: string
  entity_id: string
  entity_name: string
  subscription_id: string
  sale_no: number
  unit_number: string
  project_name: string
  buyer_name: string
  amount: string
  currency: Currency
  first_id: string
  first_no: number
  first_on: string
  first_paystack: boolean
  second_id: string | null
  second_no: number | null
  second_on: string | null
  second_paystack: boolean | null
  notice_id: string | null
  notice_on: string | null
  status: PaidTwiceStatus
  outcome: PaidTwiceOutcome | null
  note: string | null
  checked_by: string | null
  checked_at: Date | string | null
  created_at: Date | string
}

const iso = (v: Date | string) => new Date(v).toISOString()

const SELECT = sql`
  select u.id, u.entity_id, e.name as entity_name, u.subscription_id, s.number as sale_no,
    un.number as unit_number, p.name as project_name, c.name as buyer_name,
    u.amount::text as amount, u.currency,
    f.id as first_id, f.number as first_no, coalesce(ft.received_on, f.received_on)::text as first_on,
    f.paystack_transaction_id is not null as first_paystack,
    r2.id as second_id, r2.number as second_no,
    coalesce(st.received_on, r2.received_on)::text as second_on,
    r2.paystack_transaction_id is not null as second_paystack,
    n.id as notice_id, n.sent_on::text as notice_on,
    u.status::text as status, u.outcome::text as outcome, u.note, cu.name as checked_by,
    u.checked_at, u.created_at
  from paid_twice_checks u
  join entities e on e.organization_id = u.organization_id and e.id = u.entity_id
  join subscriptions s on s.organization_id = u.organization_id and s.id = u.subscription_id
  join units un on un.organization_id = s.organization_id and un.id = s.unit_id
  join projects p on p.organization_id = s.organization_id and p.id = s.project_id
  join contacts c on c.organization_id = s.organization_id and c.id = s.contact_id
  join receipts f on f.organization_id = u.organization_id and f.id = u.first_receipt_id
  left join paystack_transactions ft on ft.organization_id = f.organization_id
    and ft.id = f.paystack_transaction_id
  left join receipts r2 on r2.organization_id = u.organization_id and r2.id = u.second_receipt_id
  left join paystack_transactions st on st.organization_id = r2.organization_id
    and st.id = r2.paystack_transaction_id
  left join transfer_notices n on n.organization_id = u.organization_id
    and n.id = u.transfer_notice_id
  left join users cu on cu.id = u.checked_by_user_id`

function rowOf(r: Row): PaidTwiceRow {
  return {
    id: r.id,
    company: { id: r.entity_id, name: r.entity_name },
    subscription: {
      id: r.subscription_id,
      number: subscriptionRef(r.sale_no),
      unitNumber: r.unit_number,
      projectName: r.project_name,
      buyerName: r.buyer_name,
    },
    amount: r.amount,
    currency: r.currency,
    first: {
      id: r.first_id,
      number: receiptRef(r.first_no),
      receivedOn: r.first_on,
      throughPaystack: r.first_paystack,
    },
    second:
      r.second_id && r.second_no !== null && r.second_on
        ? {
            id: r.second_id,
            number: receiptRef(r.second_no),
            receivedOn: r.second_on,
            throughPaystack: Boolean(r.second_paystack),
          }
        : null,
    notice: r.notice_id && r.notice_on ? { id: r.notice_id, sentOn: r.notice_on } : null,
    status: r.status,
    outcome: r.outcome,
    note: r.note,
    checkedBy: r.checked_by,
    checkedAt: r.checked_at ? iso(r.checked_at) : null,
    createdAt: iso(r.created_at),
  }
}

export async function listPaidTwice(
  ctx: Ctx,
  input: z.output<typeof listPaidTwiceInput>,
): Promise<PaidTwiceList> {
  const scope = noticeScopeSql(ctx.member)
  if (scope === null) return toPage([], input, 0)
  const filters: SQL[] = [
    sql`u.organization_id = ${ctx.organizationId}`,
    sql`u.status = ${input.status}`,
  ]
  if (input.entityId) filters.push(sql`u.entity_id = ${input.entityId}`)
  if (input.subscriptionId) filters.push(sql`u.subscription_id = ${input.subscriptionId}`)
  const where = sql`where ${sql.join(filters, sql` and `)} ${scope}`
  const counted = await ctx.db.execute<{ n: number }>(
    sql`select count(*)::int as n from paid_twice_checks u ${where}`,
  )
  const total = counted.rows[0]?.n ?? 0
  if (total === 0) return toPage([], input, 0)
  const order =
    input.status === 'open' ? sql`u.created_at, u.id` : sql`u.checked_at desc, u.id desc`
  const { limit, offset } = pageOffset(input)
  const rows = await ctx.db.execute<Row>(
    sql`${SELECT} ${where} order by ${order} limit ${limit} offset ${offset}`,
  )
  return toPage(rows.rows.map(rowOf), input, total)
}

/** One check in the member's companies, else NOT_FOUND. */
export async function paidTwiceItem(ctx: Ctx, id: string, db: DbOrTx = ctx.db) {
  const scope = noticeScopeSql(ctx.member)
  if (scope === null) throw notFound()
  const r = await db.execute<Row>(
    sql`${SELECT} where u.organization_id = ${ctx.organizationId} and u.id = ${id} ${scope}`,
  )
  const row = r.rows[0]
  if (!row) throw notFound()
  return rowOf(row)
}

/** Finance home's item: open checks, over the member's companies and the location filter's. */
export async function paidTwiceHome(
  ctx: Ctx,
  input: { entityId?: string },
): Promise<{ count: number } | null> {
  const scope = noticeScopeSql(ctx.member)
  if (scope === null) return null
  const only = input.entityId ? sql`and u.entity_id = ${input.entityId}` : sql``
  const r = await ctx.db.execute<{ n: number }>(sql`select count(*)::int as n
    from paid_twice_checks u
    where u.organization_id = ${ctx.organizationId} and u.status = 'open' ${scope} ${only}`)
  const n = r.rows[0]?.n ?? 0
  return n > 0 ? { count: n } : null
}
