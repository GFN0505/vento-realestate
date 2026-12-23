import {
  type Currency,
  type listOwedInput,
  type OverdueBucket,
  type OwedList,
  type OwedRow,
  type OwedShow,
  type OwedSort,
  subscriptionRef,
  toMoneyString,
} from '@vento/shared'
import { and, eq, type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { contacts, subscriptions, units } from '@/db/schema'
import { likePattern } from '@/lib/like'
import { pageOffset, toPage } from '@/lib/paginate'
import { moneyScope } from '@/modules/payments/receipt-access'
import {
  activeDueSoonFactsSql,
  activeOverdueFactsSql,
  bucketSql,
  nextDueSql,
  type OverdueTotalsRow,
  overdueDaysSql,
  toOverdueTotals,
} from '@/modules/payments/seam'

// Buyers who owe (Finance slice 1 §2): active sales with something overdue (payments' ageing,
// exactly as Sales' Overdue buyers and Home read it) or due in the next 7 days (its twin), within
// the member's companies and projects (`moneyScope`), then ?entity= / ?project= within them. Each
// sale's facts are worked out once per request (a materialized CTE); the page, its totals, the
// chip counts and the overview's Owed to you tile are all read from that one set, so they agree.
// Owed in naira = the overdue part's naira + the due-soon part's, each at the sale's own fixed
// rate and rounded once per sale, so the rows add up to the totals exactly.

type ScopeCtx = Pick<ServiceContext, 'organizationId' | 'member'>
type ReadCtx = ScopeCtx & Pick<ServiceContext, 'db'>

export type OwedFilters = {
  entityId?: string | undefined
  projectId?: string | undefined
  q?: string | undefined
}

/** A buyer's name, a unit number, or "SUB-0098" / "98". */
function searchSql(q: string | undefined): SQL | undefined {
  if (!q) return undefined
  const pattern = likePattern(q)
  const subNumber = q.replace(/^sub-?/i, '')
  const parts = [
    sql`${contacts.name} ilike ${pattern}`,
    sql`${units.number} ilike ${pattern}`,
    /^\d{1,9}$/.test(subNumber) ? sql`${subscriptions.number} = ${Number(subNumber)}` : undefined,
  ].filter((p): p is SQL => Boolean(p))
  return sql`(${sql.join(parts, sql` or `)})`
}

/**
 * `with ow as materialized (…)`: the scope's active sales that owe something now or within 7 days,
 * after the filters, one row each: the overdue facts (`od_*`, `oldest_due_on`), the due-soon facts
 * (`ds_*`, `first_due_on`) and their sums (`owed`, `owed_ngn`). The contact and unit are joined
 * only for a search.
 */
export function owedSalesCte(ctx: ScopeCtx, f: OwedFilters, today: string): SQL {
  const overdue = activeOverdueFactsSql(sql`${subscriptions}`, today)
  const soon = activeDueSoonFactsSql(sql`${subscriptions}`, today)
  const where = and(
    moneyScope(ctx),
    // Redundant with the facts' own rule; lets the planner use the status indexes.
    eq(subscriptions.status, 'active'),
    f.entityId ? eq(subscriptions.entityId, f.entityId) : undefined,
    f.projectId ? eq(subscriptions.projectId, f.projectId) : undefined,
    searchSql(f.q),
    sql`(od.amount is not null or ds.amount is not null)`,
  )
  const joins = f.q
    ? sql`join ${contacts} on ${contacts.organizationId} = ${subscriptions.organizationId}
        and ${contacts.id} = ${subscriptions.contactId}
      join ${units} on ${units.organizationId} = ${subscriptions.organizationId}
        and ${units.id} = ${subscriptions.unitId}`
    : sql``
  return sql`with ow as materialized (
    select ${subscriptions.organizationId} as organization_id, ${subscriptions.id} as id,
      ${subscriptions.number} as number, ${subscriptions.contactId} as contact_id,
      ${subscriptions.unitId} as unit_id, ${subscriptions.projectId} as project_id,
      ${subscriptions.entityId} as entity_id, ${subscriptions.currency} as currency,
      od.amount as od_amount, od.amount_ngn_approx as od_ngn, od.oldest_due_on, od.rows as od_rows,
      ds.amount as ds_amount, ds.amount_ngn_approx as ds_ngn, ds.first_due_on, ds.rows as ds_rows,
      (coalesce(od.amount, 0) + coalesce(ds.amount, 0))::numeric(14, 2) as owed,
      (coalesce(od.amount_ngn_approx, 0) + coalesce(ds.amount_ngn_approx, 0))::numeric(14, 2)
        as owed_ngn
    from ${subscriptions} ${joins}
      left join lateral ${overdue} as od on true
      left join lateral ${soon} as ds on true
    where ${where})`
}

/**
 * One row per currency over `set`'s sales with the `part` (`od` or `ds`), and the distinct buyers
 * over every currency: `toOverdueTotals`' input, as JSON.
 */
function byCurrencySql(set: SQL, part: 'od' | 'ds'): SQL {
  const amount = sql.raw(`${part}_amount`)
  const ngn = sql.raw(`${part}_ngn`)
  return sql`(select coalesce(json_agg(t), '[]'::json) from (
      select currency, count(*)::int as sales, sum(${amount})::text as amount,
        sum(${ngn})::text as ngn,
        (select count(distinct contact_id) from ${set} where ${amount} is not null)::int as buyers
      from ${set} where ${amount} is not null group by currency) t)`
}

function showSql(show: OwedShow): SQL {
  if (show === 'overdue') return sql`od_amount is not null`
  if (show === 'due_soon') return sql`ds_amount is not null`
  return sql`true`
}

function orderSql(sort: OwedSort, x: string): SQL {
  const a = sql.raw(x)
  const first = sql`coalesce(${a}.oldest_due_on, ${a}.first_due_on)`
  return sort === 'amount'
    ? sql`${a}.owed_ngn desc, ${first} asc, ${a}.number asc`
    : sql`${first} asc, ${a}.owed_ngn desc, ${a}.number asc`
}

type ItemJson = {
  id: string
  number: number
  contact_id: string
  name: string
  has_email: boolean
  unit_id: string
  unit_number: string
  project_id: string
  project_name: string
  entity_id: string
  entity_name: string
  currency: Currency
  owed: string
  owed_ngn: string
  od_amount: string | null
  od_ngn: string | null
  od_rows: number | null
  oldest_due_on: string | null
  days: number | null
  bucket: OverdueBucket | null
  ds_amount: string | null
  ds_ngn: string | null
  ds_rows: number | null
  first_due_on: string | null
  next_due_on: string | null
}

/**
 * The page's rows with their buyer, unit, project and company; the next due date is worked out
 * for the page's rows only (after the limit).
 */
function itemsSql(today: string, sort: OwedSort, limit: number, offset: number): SQL {
  return sql`(select coalesce(json_agg(r order by r.ord), '[]'::json) from (
    select pg.ord, pg.id, pg.number, pg.contact_id, c.name, (c.email is not null) as has_email,
      pg.unit_id, u.number as unit_number, pg.project_id, p.name as project_name,
      pg.entity_id, e.name as entity_name, pg.currency,
      pg.owed::text as owed, pg.owed_ngn::text as owed_ngn,
      pg.od_amount::text as od_amount, pg.od_ngn::text as od_ngn, pg.od_rows,
      pg.oldest_due_on::text as oldest_due_on,
      case when pg.oldest_due_on is not null
        then ${overdueDaysSql(sql`pg.oldest_due_on`, today)} end as days,
      case when pg.oldest_due_on is not null
        then ${bucketSql(sql`pg.oldest_due_on`, today)} end as bucket,
      pg.ds_amount::text as ds_amount, pg.ds_ngn::text as ds_ngn, pg.ds_rows,
      pg.first_due_on::text as first_due_on,
      ${nextDueSql(sql`pg`, today)}::text as next_due_on
    from (select row_number() over (order by ${orderSql(sort, 'sh')}) as ord, sh.*
        from shown sh order by ${orderSql(sort, 'sh')} limit ${limit} offset ${offset}) pg
      join contacts c on c.organization_id = pg.organization_id and c.id = pg.contact_id
      join units u on u.organization_id = pg.organization_id and u.id = pg.unit_id
      join projects p on p.organization_id = pg.organization_id and p.id = pg.project_id
      join entities e on e.organization_id = pg.organization_id and e.id = pg.entity_id) r)`
}

function toRow(r: ItemJson): OwedRow {
  return {
    subscriptionId: r.id,
    number: subscriptionRef(r.number),
    buyer: { id: r.contact_id, name: r.name, hasEmail: r.has_email },
    unit: { id: r.unit_id, number: r.unit_number },
    project: { id: r.project_id, name: r.project_name },
    entity: { id: r.entity_id, name: r.entity_name },
    currency: r.currency,
    owed: toMoneyString(r.owed),
    owedNgnApprox: toMoneyString(r.owed_ngn),
    overdue:
      r.od_amount !== null && r.oldest_due_on !== null && r.days !== null && r.bucket !== null
        ? {
            amount: toMoneyString(r.od_amount),
            amountNgnApprox: toMoneyString(r.od_ngn ?? '0'),
            rows: r.od_rows ?? 0,
            oldestDueOn: r.oldest_due_on,
            days: r.days,
            bucket: r.bucket,
          }
        : null,
    dueSoon:
      r.ds_amount !== null && r.first_due_on !== null
        ? {
            amount: toMoneyString(r.ds_amount),
            amountNgnApprox: toMoneyString(r.ds_ngn ?? '0'),
            rows: r.ds_rows ?? 0,
            firstDueOn: r.first_due_on,
          }
        : null,
    nextDueOn: r.next_due_on,
  }
}

type Input = z.output<typeof listOwedInput>

/** The list's one statement: the page, its totals, the filtered count and the chips' counts. */
export function owedListQuery(ctx: ScopeCtx, input: Input, today: string): SQL {
  const { limit, offset } = pageOffset(input)
  return sql`${owedSalesCte(ctx, input, today)},
    shown as materialized (select * from ow where ${showSql(input.show)})
    select (select count(*) from shown)::int as total,
      (select count(*) from ow)::int as count_all,
      (select count(*) from ow where od_amount is not null)::int as count_overdue,
      (select count(*) from ow where ds_amount is not null)::int as count_due_soon,
      ${byCurrencySql(sql`shown`, 'od')} as overdue,
      ${byCurrencySql(sql`shown`, 'ds')} as due_soon,
      ${itemsSql(today, input.sort, limit, offset)} as items`
}

type ListResult = {
  total: number
  count_all: number
  count_overdue: number
  count_due_soon: number
  overdue: OverdueTotalsRow[]
  due_soon: OverdueTotalsRow[]
  items: ItemJson[]
}

export async function listOwed(ctx: ReadCtx, input: Input, today: string): Promise<OwedList> {
  const { rows } = await ctx.db.execute<ListResult>(owedListQuery(ctx, input, today))
  const r = rows[0]
  return {
    ...toPage((r?.items ?? []).map(toRow), input, r?.total ?? 0),
    totals: {
      overdue: toOverdueTotals(r?.overdue ?? []),
      dueSoon: toOverdueTotals(r?.due_soon ?? []),
    },
    counts: {
      all: r?.count_all ?? 0,
      overdue: r?.count_overdue ?? 0,
      dueSoon: r?.count_due_soon ?? 0,
    },
  }
}

// The overview's Owed to you tile (Finance slice 1 §2): the same set, summed.

export type OwedSummaryResult = {
  overdue: OverdueTotalsRow[]
  due_soon: OverdueTotalsRow[]
  by_currency: { currency: Currency; sales: number; amount: string }[]
  oldest_due_on: string | null
  by_entity: { entity_id: string; name: string; ngn: string; approximate: boolean }[]
}

/** The tile's statement: overdue and due-soon totals, owed per currency and per company. */
export function owedSummaryQuery(ctx: ScopeCtx, f: OwedFilters, today: string): SQL {
  return sql`${owedSalesCte(ctx, f, today)}
    select ${byCurrencySql(sql`ow`, 'od')} as overdue, ${byCurrencySql(sql`ow`, 'ds')} as due_soon,
      (select coalesce(json_agg(t), '[]'::json) from (
        select currency, count(*)::int as sales, sum(owed)::text as amount
        from ow group by currency) t) as by_currency,
      (select min(oldest_due_on)::text from ow) as oldest_due_on,
      (select coalesce(json_agg(json_build_object('entity_id', t.entity_id, 'name', t.name,
          'ngn', t.total::text, 'approximate', t.approximate) order by t.total desc, t.name),
          '[]'::json) from (
        select ow.entity_id, e.name, sum(ow.owed_ngn) as total,
          bool_or(ow.currency <> 'NGN') as approximate
        from ow join entities e on e.organization_id = ow.organization_id and e.id = ow.entity_id
        group by ow.entity_id, e.name) t) as by_entity`
}

export async function owedSummary(
  db: DbOrTx,
  ctx: ScopeCtx,
  f: OwedFilters,
  today: string,
): Promise<OwedSummaryResult> {
  const { rows } = await db.execute<OwedSummaryResult>(owedSummaryQuery(ctx, f, today))
  return (
    rows[0] ?? { overdue: [], due_soon: [], by_currency: [], oldest_due_on: null, by_entity: [] }
  )
}
