import {
  type CallOutcome,
  type ContactSegment,
  type Currency,
  lagosTodayIso,
  type listOverdueInput,
  type OverdueBucket,
  type OverdueList,
  type OverdueRow,
  subscriptionRef,
} from '@vento/shared'
import { and, eq, type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { contacts, subscriptions, units } from '@/db/schema'
import { likePattern } from '@/lib/like'
import {
  activeOverdueFactsSql,
  bucketSql,
  type OverdueTotalsRow,
  overdueDaysSql,
  toOverdueTotals,
} from '@/modules/payments/seam'
import { promisedUntilSql } from '../seam'
import { subscriptionScope } from '../subscription-access'

// Overdue buyers (Sales slice 7 plan §5): the active sales with something overdue, by payments'
// ageing SQL (decision 0042). The ageing helpers carry no scope of their own (PR 1 security
// review), so every list, total, Home tile and count here starts from `subscriptionScope`: the
// member's companies and projects, then ?entity= / ?project= within them. Each sale's facts are
// worked out once per request (a materialized CTE), and the page, its totals and Home's parts
// are read from that one set.

type ScopeCtx = Pick<ServiceContext, 'organizationId' | 'member'>
type ReadCtx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>

export type OverdueFilters = {
  entityId?: string | undefined
  projectId?: string | undefined
  bucket?: OverdueBucket | undefined
  segment?: ContactSegment | undefined
  q?: string | undefined
}

/** A buyer's name or phone, a unit number, or "SUB-0098" / "98". */
function searchSql(q: string | undefined): SQL | undefined {
  if (!q) return undefined
  const pattern = likePattern(q)
  const digits = q.replace(/\D/g, '').replace(/^0+/, '')
  const subNumber = q.replace(/^sub-?/i, '')
  const parts = [
    sql`${contacts.name} ilike ${pattern}`,
    sql`${units.number} ilike ${pattern}`,
    digits.length >= 3 ? sql`${contacts.phoneKey} like ${likePattern(digits)}` : undefined,
    /^\d{1,9}$/.test(subNumber) ? sql`${subscriptions.number} = ${Number(subNumber)}` : undefined,
  ].filter((p): p is SQL => Boolean(p))
  return sql`(${sql.join(parts, sql` or `)})`
}

/**
 * `with od as materialized (…)`: the scope's active overdue sales after the filters, one row
 * each with its facts (`amount`, `amount_ngn_approx`, `oldest_due_on`, `rows`). The contact and
 * unit are joined only when a filter needs them.
 */
export function overdueSalesCte(ctx: ScopeCtx, f: OverdueFilters, today: string): SQL {
  const facts = activeOverdueFactsSql(sql`${subscriptions}`, today)
  const needsContact = Boolean(f.segment || f.q)
  const where = and(
    subscriptionScope(ctx),
    // Redundant with the facts' own rule; lets the planner use the status indexes.
    eq(subscriptions.status, 'active'),
    f.entityId ? eq(subscriptions.entityId, f.entityId) : undefined,
    f.projectId ? eq(subscriptions.projectId, f.projectId) : undefined,
    f.segment ? eq(contacts.segment, f.segment) : undefined,
    searchSql(f.q),
    f.bucket ? sql`${bucketSql(sql`f.oldest_due_on`, today)} = ${f.bucket}` : undefined,
  )
  const contactJoin = needsContact
    ? sql`join ${contacts} on ${contacts.organizationId} = ${subscriptions.organizationId}
        and ${contacts.id} = ${subscriptions.contactId}`
    : sql``
  const unitJoin = f.q
    ? sql`join ${units} on ${units.organizationId} = ${subscriptions.organizationId}
        and ${units.id} = ${subscriptions.unitId}`
    : sql``
  return sql`with od as materialized (
    select ${subscriptions.organizationId} as organization_id, ${subscriptions.id} as id,
      ${subscriptions.number} as number, ${subscriptions.contactId} as contact_id,
      ${subscriptions.unitId} as unit_id, ${subscriptions.projectId} as project_id,
      ${subscriptions.entityId} as entity_id, ${subscriptions.currency} as currency,
      f.amount, f.amount_ngn_approx, f.oldest_due_on, f.rows
    from ${subscriptions} ${contactJoin} ${unitJoin}
      cross join lateral ${facts} as f
    where ${where})`
}

/** One row per currency over `od`, with the distinct buyers: `toOverdueTotals`' input. */
const BY_CURRENCY = sql`(select coalesce(json_agg(t), '[]'::json) from (
    select currency, count(*)::int as sales, sum(amount)::text as amount,
      sum(amount_ngn_approx)::text as ngn,
      (select count(distinct contact_id) from od)::int as buyers
    from od group by currency) t)`

function orderSql(sort: 'oldest' | 'amount'): SQL {
  return sort === 'amount'
    ? sql`od.amount_ngn_approx desc, od.oldest_due_on asc, od.number asc`
    : sql`od.oldest_due_on asc, od.amount_ngn_approx desc, od.number asc`
}

type ItemJson = {
  id: string
  number: number
  contact_id: string
  name: string
  phone: string | null
  segment: string | null
  time_zone: string | null
  has_email: boolean
  unit_id: string
  unit_number: string
  project_id: string
  project_name: string
  entity_id: string
  currency: Currency
  amount: string
  ngn: string
  rows: number
  oldest_due_on: string
  days: number
  bucket: OverdueBucket
  promise_on: string | null
  call_at_ms: number | null
  call_outcome: CallOutcome | null
  call_id: string | null
  reminder_at_ms: number | null
  reminder_id: string | null
}

/**
 * The page's rows with their buyer, unit, project, promise, newest call and newest reminder that
 * was sent (each by its index).
 */
function itemsSql(today: string, sort: 'oldest' | 'amount', limit: number, offset: number): SQL {
  return sql`(select coalesce(json_agg(r order by r.ord), '[]'::json) from (
    select row_number() over (order by ${orderSql(sort)}) as ord,
      od.id, od.number, od.contact_id, c.name, c.phone, c.segment, c.time_zone,
      (c.email is not null) as has_email, od.unit_id, u.number as unit_number,
      od.project_id, p.name as project_name, od.entity_id, od.currency,
      od.amount::text as amount, od.amount_ngn_approx::text as ngn, od.rows,
      od.oldest_due_on::text as oldest_due_on,
      ${overdueDaysSql(sql`od.oldest_due_on`, today)} as days,
      ${bucketSql(sql`od.oldest_due_on`, today)} as bucket,
      ${promisedUntilSql(sql`od`, today)} as promise_on,
      (extract(epoch from lc.created_at) * 1000)::bigint as call_at_ms,
      lc.outcome as call_outcome, lc.id as call_id,
      (extract(epoch from lr.created_at) * 1000)::bigint as reminder_at_ms,
      lr.id as reminder_id
    from od
      join contacts c on c.organization_id = od.organization_id and c.id = od.contact_id
      join units u on u.organization_id = od.organization_id and u.id = od.unit_id
      join projects p on p.organization_id = od.organization_id and p.id = od.project_id
      left join lateral (select sc.id, sc.created_at, sc.outcome from sales_calls sc
          where sc.organization_id = od.organization_id and sc.subscription_id = od.id
          order by sc.id desc limit 1) lc on true
      left join lateral (select pr.id, pr.created_at from payment_reminders pr
          where pr.organization_id = od.organization_id and pr.subscription_id = od.id
            and pr.status = 'sent'
          order by pr.id desc limit 1) lr on true
    order by ${orderSql(sort)}
    limit ${limit} offset ${offset}) r)`
}

/**
 * The newer of the newest call and the newest sent reminder, by id: uuidv7 ids carry the clock
 * time they were made (two writes in one transaction share created_at).
 */
function lastContactOf(r: ItemJson): OverdueRow['lastContact'] {
  const call =
    r.call_at_ms !== null && r.call_outcome && r.call_id
      ? { id: r.call_id, at: Number(r.call_at_ms), outcome: r.call_outcome }
      : null
  const reminder =
    r.reminder_at_ms !== null && r.reminder_id
      ? { id: r.reminder_id, at: Number(r.reminder_at_ms) }
      : null
  if (reminder && (!call || reminder.id > call.id)) {
    return { kind: 'reminder', at: new Date(reminder.at).toISOString() }
  }
  if (!call) return null
  return { kind: 'call', at: new Date(call.at).toISOString(), outcome: call.outcome }
}

function toRow(r: ItemJson): OverdueRow {
  return {
    subscriptionId: r.id,
    number: subscriptionRef(r.number),
    buyer: {
      id: r.contact_id,
      name: r.name,
      phone: r.phone,
      segment: r.segment as ContactSegment | null,
      timeZone: r.time_zone,
    },
    unit: { id: r.unit_id, number: r.unit_number },
    project: { id: r.project_id, name: r.project_name },
    entityId: r.entity_id,
    currency: r.currency,
    amount: r.amount,
    amountNgnApprox: r.ngn,
    rows: r.rows,
    oldestDueOn: r.oldest_due_on,
    days: r.days,
    bucket: r.bucket,
    promiseOn: r.promise_on,
    lastContact: lastContactOf(r),
    hasEmail: r.has_email,
  }
}

/** The list's one statement: the page, the filtered set's count and its totals. */
export function overdueListQuery(
  ctx: ScopeCtx,
  input: z.output<typeof listOverdueInput>,
  today: string,
): SQL {
  const limit = input.pageSize
  const offset = (input.page - 1) * input.pageSize
  return sql`${overdueSalesCte(ctx, input, today)}
    select (select count(*) from od)::int as total, ${BY_CURRENCY} as by_currency,
      ${itemsSql(today, input.sort, limit, offset)} as items`
}

/**
 * Ageing is payments' read (decision 0042), released with `finance`: while it isn't available to
 * the organization, Overdue buyers and Home's overdue parts are empty (as the applications queue
 * is without its flag).
 */
export function agesSales(ctx: Pick<ServiceContext, 'features'>): boolean {
  return ctx.features.has('finance')
}

type ListResult = { total: number; by_currency: OverdueTotalsRow[]; items: ItemJson[] }

export async function listOverdue(
  ctx: ReadCtx,
  input: z.output<typeof listOverdueInput>,
  today: string = lagosTodayIso(),
): Promise<OverdueList> {
  if (!agesSales(ctx)) {
    return {
      items: [],
      page: input.page,
      pageSize: input.pageSize,
      total: 0,
      totals: toOverdueTotals([]),
    }
  }
  const { rows } = await ctx.db.execute<ListResult>(overdueListQuery(ctx, input, today))
  const r = rows[0]
  return {
    items: (r?.items ?? []).map(toRow),
    page: input.page,
    pageSize: input.pageSize,
    total: r?.total ?? 0,
    totals: toOverdueTotals(r?.by_currency ?? []),
  }
}

// Sales Home (plan §5): the *Overdue* tile, the *Overdue buyers* panel and "promised to pay
// today", from the same set as the list over the same company and project filters.

const PANEL = 5

type PanelJson = Pick<
  ItemJson,
  | 'id'
  | 'number'
  | 'name'
  | 'unit_number'
  | 'project_name'
  | 'currency'
  | 'amount'
  | 'ngn'
  | 'oldest_due_on'
  | 'days'
  | 'bucket'
>

export type OverdueHome = {
  overdue: ReturnType<typeof toOverdueTotals>
  overduePanel: {
    subscriptionId: string
    number: string
    buyerName: string
    unitNumber: string
    projectName: string
    currency: Currency
    amount: string
    amountNgnApprox: string
    oldestDueOn: string
    days: number
    bucket: OverdueBucket
  }[]
  promises: {
    subscriptionId: string
    number: string
    buyerName: string
    unitNumber: string
    amount: string
    currency: Currency
  }[]
  promisesMore: number
}

/** Home's statement: totals, the oldest five, and (when asked) today's promises, top five. */
export function overdueHomeQuery(
  ctx: ScopeCtx,
  f: Pick<OverdueFilters, 'entityId' | 'projectId'>,
  today: string,
  withPromises: boolean,
): SQL {
  const pick = sql`od.id, od.number, c.name, u.number as unit_number, p.name as project_name,
    od.currency, od.amount::text as amount, od.amount_ngn_approx::text as ngn,
    od.oldest_due_on::text as oldest_due_on,
    ${overdueDaysSql(sql`od.oldest_due_on`, today)} as days,
    ${bucketSql(sql`od.oldest_due_on`, today)} as bucket`
  const joins = sql`join contacts c on c.organization_id = od.organization_id and c.id = od.contact_id
    join units u on u.organization_id = od.organization_id and u.id = od.unit_id
    join projects p on p.organization_id = od.organization_id and p.id = od.project_id`
  const oldest = orderSql('oldest')
  const promises = withPromises
    ? sql`, promised as (select od.* from od
          where ${promisedUntilSql(sql`od`, today)} = ${today}::text)`
    : sql`, promised as (select od.* from od where false)`
  return sql`${overdueSalesCte(ctx, f, today)} ${promises}
    select ${BY_CURRENCY} as by_currency,
      (select coalesce(json_agg(r order by r.ord), '[]'::json) from (
        select row_number() over (order by ${oldest}) as ord, ${pick}
        from od ${joins} order by ${oldest} limit ${PANEL}) r) as panel,
      (select coalesce(json_agg(r order by r.ord), '[]'::json) from (
        select row_number() over (order by ${oldest}) as ord, ${pick}
        from promised od ${joins} order by ${oldest} limit ${PANEL}) r) as promises,
      (select count(*) from promised)::int as promised`
}

type HomeResult = {
  by_currency: OverdueTotalsRow[]
  panel: PanelJson[]
  promises: PanelJson[]
  promised: number
}

export async function overdueHome(
  db: DbOrTx,
  ctx: ScopeCtx & Pick<ServiceContext, 'features'>,
  f: Pick<OverdueFilters, 'entityId' | 'projectId'>,
  today: string,
  withPromises: boolean,
): Promise<OverdueHome> {
  if (!agesSales(ctx)) {
    return { overdue: toOverdueTotals([]), overduePanel: [], promises: [], promisesMore: 0 }
  }
  const { rows } = await db.execute<HomeResult>(overdueHomeQuery(ctx, f, today, withPromises))
  const r = rows[0]
  return {
    overdue: toOverdueTotals(r?.by_currency ?? []),
    overduePanel: (r?.panel ?? []).map((p) => ({
      subscriptionId: p.id,
      number: subscriptionRef(p.number),
      buyerName: p.name,
      unitNumber: p.unit_number,
      projectName: p.project_name,
      currency: p.currency,
      amount: p.amount,
      amountNgnApprox: p.ngn,
      oldestDueOn: p.oldest_due_on,
      days: p.days,
      bucket: p.bucket,
    })),
    promises: (r?.promises ?? []).map((p) => ({
      subscriptionId: p.id,
      number: subscriptionRef(p.number),
      buyerName: p.name,
      unitNumber: p.unit_number,
      amount: p.amount,
      currency: p.currency,
    })),
    promisesMore: Math.max(0, (r?.promised ?? 0) - PANEL),
  }
}
