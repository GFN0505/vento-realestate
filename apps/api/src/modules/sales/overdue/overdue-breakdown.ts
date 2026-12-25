import {
  type ContactSegment,
  type Currency,
  Decimal,
  OVERDUE_BUCKETS,
  type OverdueBucket,
  type OverdueTotals,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { bucketSql, type OverdueTotalsRow, toOverdueTotals } from '@/modules/payments/seam'
import { agesSales, type OverdueFilters, overdueSalesCte } from './overdue-read'

// A read seam for Ask (plan ask-brick-1 §7): Overdue buyers' totals split by age band, project
// and where buyers live, never a row. One statement over the list's own set (`overdueSalesCte`:
// the member's companies and projects, then ?entity= / ?project=), so each band, project and
// segment equals the page's header with that chip or filter (parity test beside it).

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>

export type OverdueBreakdown = {
  totals: OverdueTotals
  byBucket: { bucket: OverdueBucket; totals: OverdueTotals }[]
  byProject: { projectId: string; name: string; totals: OverdueTotals }[]
  /** null segment: a buyer with none recorded. */
  bySegment: { segment: ContactSegment | null; totals: OverdueTotals }[]
}

type GroupRow = OverdueTotalsRow & { key: string | null; name: string | null }
type Result = {
  total: GroupRow[]
  bucket: GroupRow[]
  project: GroupRow[]
  segment: GroupRow[]
}

/** Per (group, currency) over `od`, with the group's distinct buyers on every row. */
function grouped(key: SQL, name: SQL, from: SQL): SQL {
  return sql`(select coalesce(json_agg(t), '[]'::json) from (
    select g.key, g.name, g.currency, count(*)::int as sales, sum(g.amount)::text as amount,
      sum(g.amount_ngn_approx)::text as ngn,
      (select count(distinct h.contact_id) from (select ${key} as key, od.contact_id ${from}) h
        where h.key is not distinct from g.key)::int as buyers
    from (select ${key} as key, ${name} as name, od.currency, od.amount, od.amount_ngn_approx
      ${from}) g
    group by g.key, g.name, g.currency) t)`
}

function toGroups(rows: readonly GroupRow[]) {
  const by = new Map<string | null, { name: string | null; rows: GroupRow[] }>()
  for (const r of rows) {
    const g = by.get(r.key) ?? { name: r.name, rows: [] }
    g.rows.push(r)
    by.set(r.key, g)
  }
  return [...by].map(([key, g]) => ({ key, name: g.name, totals: toOverdueTotals(g.rows) }))
}

const EMPTY: OverdueBreakdown = {
  totals: toOverdueTotals([]),
  byBucket: [],
  byProject: [],
  bySegment: [],
}

export async function overdueBreakdown(
  ctx: Ctx,
  f: Pick<OverdueFilters, 'entityId' | 'projectId'>,
  today: string,
): Promise<OverdueBreakdown> {
  if (!agesSales(ctx)) return EMPTY
  const plain = sql`from od`
  const withProject = sql`from od join projects p
    on p.organization_id = od.organization_id and p.id = od.project_id`
  const withContact = sql`from od join contacts c
    on c.organization_id = od.organization_id and c.id = od.contact_id`
  const bucket = bucketSql(sql`od.oldest_due_on`, today)
  const { rows } = await ctx.db.execute<Result>(sql`${overdueSalesCte(ctx, f, today)}
    select ${grouped(sql`null::text`, sql`null::text`, plain)} as total,
      ${grouped(sql`${bucket}`, sql`null::text`, plain)} as bucket,
      ${grouped(sql`od.project_id::text`, sql`p.name`, withProject)} as project,
      ${grouped(sql`c.segment::text`, sql`null::text`, withContact)} as segment`)
  const r = rows[0]
  if (!r) return EMPTY
  const order = (b: string | null) => OVERDUE_BUCKETS.indexOf(b as OverdueBucket)
  const ngnDesc = (a: { totals: OverdueTotals }, b: { totals: OverdueTotals }) =>
    new Decimal(b.totals.amountNgnApprox).comparedTo(a.totals.amountNgnApprox)
  return {
    totals: toOverdueTotals(r.total.map((t) => ({ ...t, currency: t.currency as Currency }))),
    byBucket: toGroups(r.bucket)
      .sort((a, b) => order(a.key) - order(b.key))
      .map((g) => ({ bucket: g.key as OverdueBucket, totals: g.totals })),
    byProject: toGroups(r.project)
      .map((g) => ({ projectId: g.key ?? '', name: g.name ?? '', totals: g.totals }))
      .sort((a, b) => ngnDesc(a, b) || a.name.localeCompare(b.name)),
    bySegment: toGroups(r.segment)
      .map((g) => ({ segment: g.key as ContactSegment | null, totals: g.totals }))
      .sort(ngnDesc),
  }
}
