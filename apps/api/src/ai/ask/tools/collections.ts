import {
  CONTACT_SEGMENT_LABELS,
  hasPermission,
  lagosMonthOf,
  type OverdueTotals,
  type PermissionSet,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { receipts, subscriptions } from '@/db/schema'
import { collectedRows, monthFigureOf } from '@/modules/finance/collected'
import { owedSummary } from '@/modules/finance/owed-read'
import { toOverdueTotals } from '@/modules/payments/seam'
import { overdueBreakdown } from '@/modules/sales/overdue/overdue-breakdown'
import { basisLine, day, money, nairaFigure, perCurrency } from './format'
import { type ToolContext, withParts } from './parts'
import { narrow, searchOf, whereOf } from './scope'

// collection_figures (plan §7): Overdue buyers' totals by band, project and where buyers live
// (`overdueBreakdown`), Buyers who owe's due this week (`owedSummary`) and Receipts' counted
// money for a period (`collectedRows`). Totals only, never a buyer or a receipt.

// Overdue buyers is a Sales page: Sales view opens it (Finance roles have Sales view by default).
const salesView = (p: PermissionSet) => hasPermission(p, 'sales', 'view')
const financeView = (p: PermissionSet) => hasPermission(p, 'finance', 'view')

/** At most a year and a day, as Receipts' own date filter. */
const MAX_RANGE_DAYS = 366
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

type Narrowed = Awaited<ReturnType<typeof narrow>>

function figures(t: OverdueTotals) {
  return {
    amount: nairaFigure(t.amountNgnApprox, t.approximate),
    per_currency: t.byCurrency.length > 1 ? perCurrency(t.byCurrency) : undefined,
    sales: t.sales,
    buyers: t.buyers,
  }
}

function label(base: string, n: Narrowed): string {
  const where = whereOf(n)
  return where ? `${base} · ${where}` : base
}

async function overdue(ctx: ToolContext, n: Narrowed) {
  const b = await overdueBreakdown(
    ctx,
    { entityId: n.company?.id, projectId: n.project?.id },
    ctx.today,
  )
  return {
    overdue: figures(b.totals),
    by_age: b.byBucket.map((x) => ({ days_overdue: x.bucket, ...figures(x.totals) })),
    by_project: b.byProject.map((x) => ({ project: x.name, ...figures(x.totals) })),
    by_where_buyers_live: b.bySegment.map((x) => ({
      segment: x.segment ? CONTACT_SEGMENT_LABELS[x.segment] : 'Not recorded',
      ...figures(x.totals),
    })),
    basis: basisLine(b.totals.sales, 'sale', 'sales', whereOf(n)),
    link: ctx.links.mint('overdue_buyers', {
      label: label('Overdue buyers', n),
      search: searchOf(n),
    }),
  }
}

async function dueSoon(ctx: ToolContext, n: Narrowed) {
  const r = await owedSummary(
    ctx.db,
    ctx,
    { entityId: n.company?.id, projectId: n.project?.id },
    ctx.today,
  )
  const t = toOverdueTotals(r.due_soon)
  return {
    period:
      'due from today to 7 days on (Buyers who owe shows this week; there is no longer range)',
    due_this_week: figures(t),
    basis: basisLine(t.sales, 'sale', 'sales', whereOf(n)),
    link: ctx.links.mint('buyers_who_owe', {
      label: label('Buyers who owe', n),
      search: searchOf(n),
    }),
  }
}

function rangeOf(ctx: ToolContext, from: string, to: string) {
  const month = lagosMonthOf(ctx.today, 0)
  const range = { from: from || month.from, to: to || (from ? ctx.today : month.to) }
  if (!ISO_DAY.test(range.from) || !ISO_DAY.test(range.to)) {
    return { problem: { invalid: 'Use dates as YYYY-MM-DD.' }, range }
  }
  const days = (Date.parse(range.to) - Date.parse(range.from)) / 86_400_000
  if (days < 0) return { problem: { invalid: 'The end is before the start.' }, range }
  if (days > MAX_RANGE_DAYS) return { problem: { invalid: 'Ask for a year or less.' }, range }
  return { problem: null, range }
}

async function received(ctx: ToolContext, n: Narrowed, from: string, to: string) {
  const { problem, range } = rangeOf(ctx, from, to)
  if (problem) return problem
  const filter = and(
    n.company ? eq(receipts.entityId, n.company.id) : undefined,
    n.project ? eq(subscriptions.projectId, n.project.id) : undefined,
  )
  const rows = await collectedRows(ctx.db, ctx, filter, range)
  const m = monthFigureOf(rows, 'current')
  return {
    from: day(range.from),
    to: day(range.to),
    received: money(m.amountNgn),
    receipts: m.count,
    of_which_cash_held_for_review: money(m.heldNgn),
    per_currency: perCurrency(m.byCurrency),
    basis: basisLine(m.count, 'receipt', 'receipts', whereOf(n)),
    link: ctx.links.mint('receipts', { label: 'Receipts' }),
  }
}

type Input = { company: string; project: string; from: string; to: string }

function narrowed(run: (ctx: ToolContext, n: Narrowed, input: Input) => Promise<object>) {
  return async (ctx: ToolContext, input: Input) => {
    const n = await narrow(ctx, input)
    return (n.problem ?? (await run(ctx, n, input))) as Record<string, unknown>
  }
}

export const collectionFigures = withParts({
  name: 'collection_figures',
  description:
    'Money buyers owe and pay, as Overdue buyers, Buyers who owe and Receipts show it. Amounts are in naira (≈ when a foreign sale is in it, at its own fixed rate).',
  fields: {
    project: 'A project name to narrow to, or "" for all the person can open.',
    company:
      'One of the organization’s companies to narrow to, or "" for all (never the organization’s own name).',
    from: 'For received: the first day, YYYY-MM-DD, or "" for the start of this month.',
    to: 'For received: the last day, YYYY-MM-DD, or "" for today or the end of this month.',
  },
  parts: {
    overdue: {
      says: 'overdue now: the total, by days overdue (1-30, 31-60, 61-90, 90+), by project and by where buyers live',
      feature: 'finance',
      can: salesView,
      run: narrowed(overdue),
    },
    due_soon: {
      says: 'what falls due from today to 7 days on (the only "due" range Vento Real Estate shows)',
      feature: 'finance',
      can: financeView,
      run: narrowed(dueSoon),
    },
    received: {
      says: 'money received (counted receipts) between two days, at most a year apart',
      feature: 'finance',
      can: financeView,
      run: narrowed((ctx, n, input) => received(ctx, n, input.from, input.to)),
    },
  },
})
