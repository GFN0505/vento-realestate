import {
  type Currency,
  type listTransferNoticesInput,
  NOTICE_STALE_DAYS,
  type NotSeenReason,
  receiptRef,
  subscriptionRef,
  type TransferNoticeItem,
  type TransferNoticeList,
  type TransferNoticeRow,
  type TransferNoticeStatus,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { notFound } from '@/lib/errors'
import { pageOffset, toPage } from '@/lib/paginate'
import { noticeScopeSql } from './scope'

// Transfers to check (plan §7): the notices of the member's companies. A member limited to
// projects sees none (company money isn't any project's), and a notice outside the member's
// companies or organization is NOT_FOUND. Waiting oldest first (the queue); received and not
// seen newest closed first. Two queries a page (the count, then the rows).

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
  sent_on: string
  bank_reference: string | null
  status: TransferNoticeStatus
  created_at: Date | string
  stale: boolean
  receipt_id: string | null
  receipt_no: number | null
  reason: NotSeenReason | null
  note: string | null
  shown_changed: boolean
  has_file: boolean
  closed_by: string | null
  closed_at: Date | string | null
}

/** `payment_page_accounts.accounts`, as B2 keeps it. */
type Shown = { currency: Currency; accounts: TransferNoticeItem['shown']['accounts'] }

const iso = (v: Date | string) => new Date(v).toISOString()

/** The row's columns and joins; `extra` adds columns after them, `joins` joins after them. */
const selectWith = (extra: SQL = sql``, joins: SQL = sql``) => sql`
  select u.id, u.entity_id, e.name as entity_name, u.subscription_id, s.number as sale_no,
    un.number as unit_number, p.name as project_name, c.name as buyer_name,
    u.amount::text as amount, u.currency, u.sent_on::text as sent_on, u.bank_reference,
    u.status::text as status, u.created_at,
    (u.status = 'waiting' and u.created_at < now() - make_interval(days => ${NOTICE_STALE_DAYS})) as stale,
    u.receipt_id, r.number as receipt_no, u.reason::text as reason, u.note, u.shown_changed,
    u.file_id is not null as has_file, cu.name as closed_by, u.closed_at ${extra}
  from transfer_notices u
  join entities e on e.organization_id = u.organization_id and e.id = u.entity_id
  join subscriptions s on s.organization_id = u.organization_id and s.id = u.subscription_id
  join units un on un.organization_id = s.organization_id and un.id = s.unit_id
  join projects p on p.organization_id = s.organization_id and p.id = s.project_id
  join contacts c on c.organization_id = s.organization_id and c.id = s.contact_id
  left join receipts r on r.organization_id = u.organization_id and r.id = u.receipt_id
  left join users cu on cu.id = u.closed_by_user_id ${joins}`

function rowOf(r: Row): TransferNoticeRow {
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
    sentOn: r.sent_on,
    bankReference: r.bank_reference,
    status: r.status,
    createdAt: iso(r.created_at),
    stale: r.stale,
    receipt:
      r.receipt_id && r.receipt_no !== null
        ? { id: r.receipt_id, number: receiptRef(r.receipt_no) }
        : null,
    reason: r.reason,
    note: r.note,
    shownChanged: r.shown_changed,
    hasFile: r.has_file,
    closedBy: r.closed_by,
    closedAt: r.closed_at ? iso(r.closed_at) : null,
  }
}

export async function listTransferNotices(
  ctx: Ctx,
  input: z.output<typeof listTransferNoticesInput>,
): Promise<TransferNoticeList> {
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
    sql`select count(*)::int as n from transfer_notices u ${where}`,
  )
  const total = counted.rows[0]?.n ?? 0
  if (total === 0) return toPage([], input, 0)
  const order =
    input.status === 'waiting' ? sql`u.created_at, u.id` : sql`u.closed_at desc, u.id desc`
  const { limit, offset } = pageOffset(input)
  const rows = await ctx.db.execute<Row>(
    sql`${selectWith()} ${where} order by ${order} limit ${limit} offset ${offset}`,
  )
  return toPage(rows.rows.map(rowOf), input, total)
}

/** One notice in the member's companies (else NOT_FOUND), with the bank details shown. */
export async function transferNoticeItem(
  ctx: Ctx,
  id: string,
  db: DbOrTx = ctx.db,
): Promise<TransferNoticeItem> {
  const scope = noticeScopeSql(ctx.member)
  if (scope === null) throw notFound()
  const r = await db.execute<Row & { shown: Shown; shown_at: Date | string }>(sql`${selectWith(
    sql`, pa.accounts as shown, pa.first_shown_at as shown_at`,
    sql`join payment_page_accounts pa on pa.organization_id = u.organization_id
      and pa.id = u.shown_accounts_id`,
  )}
    where u.organization_id = ${ctx.organizationId} and u.id = ${id} ${scope}`)
  const row = r.rows[0]
  if (!row) throw notFound()
  return {
    ...rowOf(row),
    shown: {
      currency: row.shown.currency,
      accounts: row.shown.accounts,
      firstShownAt: iso(row.shown_at),
    },
  }
}
