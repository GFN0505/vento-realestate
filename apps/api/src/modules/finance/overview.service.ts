import {
  addDays,
  type CollectedTile,
  Decimal,
  type FinanceOverview,
  type financeOverviewInput,
  lagosMonthOf,
  type OwedTile,
  overdueBucket,
  toMoneyString,
  type YouOweTile,
} from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { runQueries } from '@/db/run-queries'
import { receipts } from '@/db/schema'
import { readCashTile } from '@/modules/ledger/seam'
import { nairaFirst, toOverdueTotals } from '@/modules/payments/seam'
import { inCompanies, isLive } from './bills/scope'
import { collectedRows, monthFigureOf } from './collected'
import { owedSummary } from './owed-read'
import { readSpent } from './spent'
import { readTaxesDue, taxesDueAvailable } from './taxes/taxes-due'

// The Finance overview (Finance slice 1, decision 0055 as amended by 0058): an ordered list of
// tiles, each with its own availability check. A tile whose source isn't available is left out of
// the output (absent, not null or zero) and its query never runs. Finance slice 4 adds Cash
// (`finance.ledger`, decision 0073); slices 8 and 9 add You owe and Spent (`finance.vendor_bills`)
// and Taxes due next (`finance.tax`) here. Every figure is over the member's companies and projects; ?entity=
// outside them gives empty figures, never an error.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>
type Input = z.output<typeof financeOverviewInput>

type Tile<T> = {
  /** Whether the tile's source is available to the organization. */
  available: (ctx: Ctx) => boolean
  /** Undefined leaves the tile out (Cash before any company's books have started). */
  read: (ctx: Ctx, input: Input, today: string) => Promise<T | undefined>
}

/** Collected this month (to today) and the whole of last month, per currency and company. */
async function readCollected(ctx: Ctx, input: Input, today: string): Promise<CollectedTile> {
  // The receipt's own company, as Receipts' list narrows it.
  const filter = input.entityId ? eq(receipts.entityId, input.entityId) : undefined
  const rows = await collectedRows(
    ctx.db,
    ctx,
    filter,
    lagosMonthOf(today, 0),
    lagosMonthOf(today, -1),
  )
  const perEntity = new Map<string, { name: string; ngn: Decimal; count: number }>()
  for (const r of input.entityId ? [] : rows) {
    if (r.current.count === 0) continue
    const e = perEntity.get(r.entityId) ?? { name: r.entityName, ngn: new Decimal(0), count: 0 }
    perEntity.set(r.entityId, {
      name: e.name,
      ngn: e.ngn.plus(r.current.ngn),
      count: e.count + r.current.count,
    })
  }
  return {
    thisMonth: monthFigureOf(rows, 'current'),
    lastMonth: monthFigureOf(rows, 'previous'),
    byEntity: [...perEntity]
      .sort(([, a], [, b]) => b.ngn.comparedTo(a.ngn) || a.name.localeCompare(b.name))
      .map(([entityId, e]) => ({
        entityId,
        name: e.name,
        amountNgn: toMoneyString(e.ngn),
        count: e.count,
      })),
  }
}

/** Owed to you: overdue and due this week over active sales, from Buyers who owe's own set. */
async function readOwed(ctx: Ctx, input: Input, today: string): Promise<OwedTile> {
  const r = await owedSummary(ctx.db, ctx, { entityId: input.entityId }, today)
  const overdue = toOverdueTotals(r.overdue)
  const dueSoon = toOverdueTotals(r.due_soon)
  return {
    amountNgnApprox: toMoneyString(
      new Decimal(overdue.amountNgnApprox).plus(dueSoon.amountNgnApprox),
    ),
    approximate: r.by_currency.some((c) => c.currency !== 'NGN'),
    byCurrency: r.by_currency
      .map((c) => ({ currency: c.currency, amount: toMoneyString(c.amount), sales: c.sales }))
      .sort(nairaFirst),
    overdue,
    dueSoon,
    buyersLate: overdue.buyers,
    oldestBucket: r.oldest_due_on ? overdueBucket(r.oldest_due_on, today).bucket : null,
    byEntity: input.entityId
      ? []
      : r.by_entity.map((e) => ({
          entityId: e.entity_id,
          name: e.name,
          amountNgnApprox: toMoneyString(e.ngn),
          approximate: e.approximate,
        })),
  }
}

/**
 * Cash (owner Q4–Q5): the ledger balances of the bank accounts in scope, at booked rates. Left out
 * when no company in scope has started; not-started companies are named, catching-up ones flagged.
 */
function readCash(ctx: Ctx, input: Input, today: string) {
  return readCashTile(ctx, { entityId: input.entityId, on: today })
}

/** How far ahead You owe looks: bills due within this many days of the Lagos today (spec copy). */
const YOU_OWE_DAYS = 7

/**
 * You owe (Finance slice 8 plan §5): approved and part-paid bills due within 7 days of the Lagos
 * today or overdue, per company, and beside them what the same bills owe later, from the bill records (bills are NGN). The close checklist's
 * trade payables check proves the ledger agrees. Slice 9 takes payments off.
 */
async function readYouOwe(ctx: Ctx, input: Input, today: string): Promise<YouOweTile> {
  const until = addDays(today, YOU_OWE_DAYS)
  const result = await ctx.db.execute<{
    entity_id: string
    name: string
    week_amount: string
    week_count: number
    late_amount: string
    late_count: number
    later_amount: string
    later_count: number
  }>(sql`
    select b.entity_id, e.name,
      coalesce(sum(o.left_ngn) filter (where b.due_date between ${today} and ${until}), 0)::text
        as week_amount,
      (count(*) filter (where b.due_date between ${today} and ${until}))::int as week_count,
      coalesce(sum(o.left_ngn) filter (where b.due_date < ${today}), 0)::text as late_amount,
      (count(*) filter (where b.due_date < ${today}))::int as late_count,
      coalesce(sum(o.left_ngn) filter (where b.due_date > ${until}), 0)::text as later_amount,
      (count(*) filter (where b.due_date > ${until}))::int as later_count
    from vendor_bills b
    join entities e on e.organization_id = b.organization_id and e.id = b.entity_id
    -- What is left of each bill: its total less what live payments settled (slice 9).
    cross join lateral (
      select b.total - coalesce(sum(p.settled), 0) as left_ngn from bill_payments p
      where p.organization_id = b.organization_id and p.bill_id = b.id and ${isLive('p.id')}
    ) o
    where b.organization_id = ${ctx.organizationId}
      and b.status in ('approved', 'part_paid')
      and ${inCompanies(ctx.member, sql`b.entity_id`)}
      ${input.entityId ? sql`and b.entity_id = ${input.entityId}` : sql``}
    group by b.entity_id, e.name`)
  const sum = (pick: (r: (typeof result.rows)[number]) => string) =>
    result.rows.reduce((t, r) => t.plus(pick(r)), new Decimal(0))
  const week = { amountNgn: toMoneyString(sum((r) => r.week_amount)), count: 0 }
  const overdue = { amountNgn: toMoneyString(sum((r) => r.late_amount)), count: 0 }
  const later = { amountNgn: toMoneyString(sum((r) => r.later_amount)), count: 0 }
  for (const r of result.rows) {
    week.count += r.week_count
    overdue.count += r.late_count
    later.count += r.later_count
  }
  return {
    amountNgn: toMoneyString(new Decimal(week.amountNgn).plus(overdue.amountNgn)),
    count: week.count + overdue.count,
    dueThisWeek: week,
    overdue,
    dueLater: later.count > 0 ? later : null,
    // The breakdown is of the headline (this week and overdue): a company owing only later isn't in it.
    byEntity: input.entityId
      ? []
      : result.rows
          .filter((r) => r.week_count + r.late_count > 0)
          .map((r) => ({
            entityId: r.entity_id,
            name: r.name,
            amount: new Decimal(r.week_amount).plus(r.late_amount),
            count: r.week_count + r.late_count,
          }))
          .sort((a, b) => b.amount.comparedTo(a.amount) || a.name.localeCompare(b.name))
          .map((r) => ({
            entityId: r.entityId,
            name: r.name,
            amountNgn: toMoneyString(r.amount),
            count: r.count,
          })),
  }
}

/** You owe reads bills, kept per company: a member limited to projects sees none (Q13). */
export const youOweAvailable = (ctx: Pick<Ctx, 'features' | 'member'>): boolean =>
  ctx.features.has('finance') &&
  ctx.features.has('finance.vendor_bills') &&
  ctx.member.projectIds === null

/** Cash is a Finance figure on the ledger, never project data (decision 0073). */
export const cashAvailable = (ctx: Pick<Ctx, 'features' | 'member'>): boolean =>
  ctx.features.has('finance') &&
  ctx.features.has('finance.ledger') &&
  ctx.member.projectIds === null

/**
 * Spent (slice 9) is cash out on bills read from the ledger: it needs both flags, and like Cash it
 * is company data, never a project's (decision 0073).
 */
export const spentAvailable = (ctx: Pick<Ctx, 'features' | 'member'>): boolean =>
  cashAvailable(ctx) && ctx.features.has('finance.vendor_bills')

/** The tiles in the order they're drawn. */
export const OVERVIEW_TILES = {
  collected: { available: (ctx) => ctx.features.has('finance'), read: readCollected },
  owed: { available: (ctx) => ctx.features.has('finance'), read: readOwed },
  cash: { available: cashAvailable, read: readCash },
  youOwe: { available: youOweAvailable, read: readYouOwe },
  spent: { available: spentAvailable, read: readSpent },
  taxesDue: { available: taxesDueAvailable, read: readTaxesDue },
} as const satisfies {
  [K in Exclude<keyof FinanceOverview, 'asOf'>]: Tile<NonNullable<FinanceOverview[K]>>
}

/** A tile's figure, or undefined (and no query) when its source isn't available. */
function readIf<T>(tile: Tile<T>, ctx: Ctx, input: Input, today: string) {
  return (): Promise<T | undefined> =>
    tile.available(ctx) ? tile.read(ctx, input, today) : Promise.resolve(undefined)
}

export async function financeOverview(
  ctx: Ctx,
  input: Input,
  today: string,
): Promise<FinanceOverview> {
  const [collected, owed, cash, youOwe, spent, taxesDue] = await runQueries(ctx.db, [
    readIf(OVERVIEW_TILES.collected, ctx, input, today),
    readIf(OVERVIEW_TILES.owed, ctx, input, today),
    readIf(OVERVIEW_TILES.cash, ctx, input, today),
    readIf(OVERVIEW_TILES.youOwe, ctx, input, today),
    readIf(OVERVIEW_TILES.spent, ctx, input, today),
    readIf(OVERVIEW_TILES.taxesDue, ctx, input, today),
  ])
  return {
    asOf: today,
    ...(collected && { collected }),
    ...(owed && { owed }),
    ...(cash && { cash }),
    ...(youOwe && { youOwe }),
    ...(spent && { spent }),
    ...(taxesDue && { taxesDue }),
  }
}
