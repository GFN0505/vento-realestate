import {
  type CollectedTile,
  Decimal,
  type FinanceOverview,
  type financeOverviewInput,
  lagosMonthOf,
  type OwedTile,
  overdueBucket,
  toMoneyString,
} from '@vento/shared'
import { eq } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { runQueries } from '@/db/run-queries'
import { receipts } from '@/db/schema'
import { readCashTile } from '@/modules/ledger/seam'
import { nairaFirst, toOverdueTotals } from '@/modules/payments/seam'
import { collectedRows, monthFigureOf } from './collected'
import { owedSummary } from './owed-read'

// The Finance overview (Finance slice 1, decision 0055 as amended by 0058): an ordered list of
// tiles, each with its own availability check. A tile whose source isn't available is left out of
// the output (absent, not null or zero) and its query never runs. Finance slice 4 adds Cash
// (`finance.ledger`, decision 0073); later slices add You owe and Spent (`finance.vendor_bills`)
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

/** Cash is a Finance figure on the ledger, never project data (decision 0073). */
export const cashAvailable = (ctx: Pick<Ctx, 'features' | 'member'>): boolean =>
  ctx.features.has('finance') &&
  ctx.features.has('finance.ledger') &&
  ctx.member.projectIds === null

/** The tiles in the order they're drawn. */
export const OVERVIEW_TILES = {
  collected: { available: (ctx) => ctx.features.has('finance'), read: readCollected },
  owed: { available: (ctx) => ctx.features.has('finance'), read: readOwed },
  cash: { available: cashAvailable, read: readCash },
} as const satisfies {
  // TODO(slice 8 PR 2): the You owe tile reads approved bills; until then it is left out.
  [K in Exclude<keyof FinanceOverview, 'asOf' | 'youOwe'>]: Tile<NonNullable<FinanceOverview[K]>>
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
  const [collected, owed, cash] = await runQueries(ctx.db, [
    readIf(OVERVIEW_TILES.collected, ctx, input, today),
    readIf(OVERVIEW_TILES.owed, ctx, input, today),
    readIf(OVERVIEW_TILES.cash, ctx, input, today),
  ])
  return {
    asOf: today,
    ...(collected && { collected }),
    ...(owed && { owed }),
    ...(cash && { cash }),
  }
}
