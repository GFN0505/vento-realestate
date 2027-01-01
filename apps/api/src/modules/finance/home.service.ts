import {
  addDays,
  Decimal,
  type FinanceHome,
  type financeHomeInput,
  hasPermission,
  lagosTodayIso,
  percentPaid,
  type RefundDueRow,
  subscriptionRef,
  toMoneyString,
} from '@vento/shared'
import { and, eq, type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { runQueries } from '@/db/run-queries'
import {
  contacts,
  projects,
  refundPayments,
  refunds,
  scheduleRows,
  subscriptions,
  units,
} from '@/db/schema'
import { readCashTile } from '@/modules/ledger/seam'
import { overdueTotals } from '@/modules/payments/ageing'
import { paidTwiceHome } from '@/modules/payments/paid-twice/read'
import { moneyScope } from '@/modules/payments/receipt-access'
import {
  transfersHome,
  transfersHomeAvailable,
} from '@/modules/payments/transfer-notices/home-item'
import { billsDue } from './bills-due'
import { collectedRows, monthFigureOf } from './collected'
import { cashAvailable, youOweAvailable } from './overview.service'
import { unmatchedHome, unmatchedHomeAvailable } from './paystack/money/home-item'
import { taxesDueAvailable, whtDue } from './taxes/taxes-due'

// Finance home (Sales slice 7 plan §5, payments slice 4–5): Finance's *Overdue* tile (the same SQL
// as Sales' Overdue buyers), the MD's *Collected this month*, the *Refund due* queue and (Finance
// slice 9) *Bills to pay*, in one round trip over the member's companies and projects, narrowed
// by ?entity= / ?project=. Outside scope gives empty parts, never an error. Months are Lagos
// months.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>
type Input = z.output<typeof financeHomeInput>

const QUEUE = 5

/** The Lagos month `today` falls in: its first day and the next month's first day. */
export function lagosMonth(today: string): { from: string; to: string } {
  const [y = 0, m = 1] = today.split('-').map(Number)
  const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`
  return { from: `${today.slice(0, 7)}-01`, to: next }
}

/** ?entity= and ?project= as a condition on `subscriptions`. */
function narrowed(input: Input): SQL | undefined {
  return and(
    input.entityId ? eq(subscriptions.entityId, input.entityId) : undefined,
    input.projectId ? eq(subscriptions.projectId, input.projectId) : undefined,
  )
}

/**
 * Counted receipts received this month (to the month's end), in naira at each receipt's rate: the
 * overview's Collected SQL (`collected.ts`), summed over companies and currencies.
 */
async function collected(ctx: Ctx, input: Input, month: { from: string; to: string }) {
  const rows = await collectedRows(ctx.db, ctx, narrowed(input), {
    from: month.from,
    to: addDays(month.to, -1),
  })
  const figure = monthFigureOf(rows, 'current')
  return { ngn: figure.amountNgn, count: figure.count }
}

/**
 * What fell due this month on live rows of each open sale's newest schedule, and what was paid on
 * those rows (counted allocations, capped at the row), in naira at each sale's own fixed rate.
 */
async function fellDue(ctx: Ctx, input: Input, month: { from: string; to: string }) {
  const rate = sql`coalesce(${subscriptions.fxRate}, 1)`
  const paid = sql`least(${scheduleRows.amount}, coalesce((select sum(a.amount)
      from receipt_allocations a
      join receipts rc on rc.organization_id = a.organization_id and rc.id = a.receipt_id
      where a.organization_id = ${scheduleRows.organizationId} and a.schedule_row_id = ${scheduleRows.id}
        and rc.status <> 'reversed'), 0))`
  const [row] = await ctx.db
    .select({
      due: sql<string>`coalesce(sum(round(${scheduleRows.amount} * ${rate}, 2)), 0)::text`,
      paid: sql<string>`coalesce(sum(round(${paid} * ${rate}, 2)), 0)::text`,
    })
    .from(scheduleRows)
    .innerJoin(
      subscriptions,
      and(
        eq(subscriptions.organizationId, scheduleRows.organizationId),
        eq(subscriptions.id, scheduleRows.subscriptionId),
      ),
    )
    .where(
      and(
        moneyScope(ctx),
        narrowed(input),
        eq(scheduleRows.organizationId, ctx.organizationId),
        sql`${scheduleRows.voidedAt} is null`,
        sql`${scheduleRows.dueOn} >= ${month.from}::date and ${scheduleRows.dueOn} < ${month.to}::date`,
        sql`${subscriptions.status} in ('offered', 'active', 'completed')`,
        sql`${scheduleRows.version} = (select max(v.version) from schedule_rows v
          where v.organization_id = ${subscriptions.organizationId}
            and v.subscription_id = ${subscriptions.id})`,
      ),
    )
  return { due: row?.due ?? '0', paid: row?.paid ?? '0' }
}

/** Refunds with something still to pay, oldest first, and how many there are. */
async function refundsDue(
  ctx: Ctx,
  input: Input,
): Promise<{ rows: RefundDueRow[]; total: number }> {
  const refunded = sql`coalesce((select sum(${refundPayments.amount}) from ${refundPayments}
    where ${refundPayments.organizationId} = ${refunds.organizationId}
      and ${refundPayments.refundId} = ${refunds.id}), 0)`
  const rows = await ctx.db
    .select({
      refundId: refunds.id,
      subscriptionId: refunds.subscriptionId,
      number: subscriptions.number,
      buyerName: contacts.name,
      unitNumber: units.number,
      projectName: projects.name,
      currency: refunds.currency,
      due: refunds.due,
      outstanding: sql<string>`(${refunds.due} - ${refunded})::numeric(14, 2)::text`,
      createdAt: refunds.createdAt,
      total: sql<number>`(count(*) over ())::int`,
    })
    .from(refunds)
    .innerJoin(
      subscriptions,
      and(
        eq(subscriptions.organizationId, refunds.organizationId),
        eq(subscriptions.id, refunds.subscriptionId),
      ),
    )
    .innerJoin(
      contacts,
      and(
        eq(contacts.organizationId, subscriptions.organizationId),
        eq(contacts.id, subscriptions.contactId),
      ),
    )
    .innerJoin(
      units,
      and(
        eq(units.organizationId, subscriptions.organizationId),
        eq(units.id, subscriptions.unitId),
      ),
    )
    .innerJoin(
      projects,
      and(
        eq(projects.organizationId, subscriptions.organizationId),
        eq(projects.id, subscriptions.projectId),
      ),
    )
    .where(and(moneyScope(ctx), narrowed(input), sql`${refunds.due} > ${refunded}`))
    .orderBy(refunds.createdAt, refunds.id)
    .limit(QUEUE)
  return {
    total: rows[0]?.total ?? 0,
    rows: rows.map((r) => ({
      refundId: r.refundId,
      subscriptionId: r.subscriptionId,
      subscriptionNumber: subscriptionRef(r.number),
      buyerName: r.buyerName,
      unitNumber: r.unitNumber,
      projectName: r.projectName,
      currency: r.currency as RefundDueRow['currency'],
      due: r.due,
      outstanding: toMoneyString(r.outstanding),
      recordedOn: lagosTodayIso(r.createdAt),
    })),
  }
}

export async function financeHome(
  ctx: Ctx,
  input: Input,
  today: string = lagosTodayIso(),
): Promise<FinanceHome> {
  const month = lagosMonth(today)
  const queue = hasPermission(ctx.member.permissions, 'finance', 'create')
  // Owner Q6: *Cash, all companies* is the overview's Cash read. Cash is company data (0073), so
  // a project filter leaves it out rather than showing a company's cash as the project's.
  const withCash = cashAvailable(ctx) && !input.projectId
  // Slice 9: Bills to pay are company data on vendor bills (slice 8 Q13), so like Cash a project
  // filter leaves them out; they are Finance create's work (the queue's one action is Pay).
  const withBills = queue && youOweAvailable(ctx) && !input.projectId
  // Slice 10: WHT to remit is company data too, and Finance create's work (Record remittance).
  const withWht = queue && taxesDueAvailable(ctx) && !input.projectId
  // Slice 12: Unmatched money in is company money too (Finance view, finance.paystack).
  const withUnmatched = unmatchedHomeAvailable(ctx) && !input.projectId
  // B3: buyers' "I've sent it" notices are company money too (Finance view, finance.payment_page).
  const withTransfers = transfersHomeAvailable(ctx) && !input.projectId
  // B3b: Paid twice? checks are company money too, raised whether or not the page is on.
  const withTwice =
    hasPermission(ctx.member.permissions, 'finance', 'view') &&
    ctx.member.projectIds === null &&
    !input.projectId
  const [overdue, got, due, refundQueue, cash, bills, wht, unmatched, transfers, twice] =
    await runQueries(ctx.db, [
      () => overdueTotals(ctx.db, ctx, today, narrowed(input)),
      () => collected(ctx, input, month),
      () => fellDue(ctx, input, month),
      () => (queue ? refundsDue(ctx, input) : Promise.resolve({ rows: [], total: 0 })),
      () =>
        withCash
          ? readCashTile(ctx, { entityId: input.entityId, on: today })
          : Promise.resolve(undefined),
      () =>
        withBills
          ? billsDue(ctx, { entityId: input.entityId }, today, QUEUE)
          : Promise.resolve(null),
      () =>
        withWht ? whtDue(ctx, { entityId: input.entityId }, today, QUEUE) : Promise.resolve(null),
      () =>
        withUnmatched ? unmatchedHome(ctx, { entityId: input.entityId }) : Promise.resolve(null),
      () =>
        withTransfers ? transfersHome(ctx, { entityId: input.entityId }) : Promise.resolve(null),
      () => (withTwice ? paidTwiceHome(ctx, { entityId: input.entityId }) : Promise.resolve(null)),
    ])
  const dueNgn = new Decimal(due.due)
  return {
    overdue,
    collected: {
      amountNgn: toMoneyString(got.ngn),
      count: got.count,
      dueThisMonthNgn: toMoneyString(dueNgn),
      paidOfDuePercent: dueNgn.gt(0)
        ? percentPaid(toMoneyString(due.paid), dueNgn.toFixed(2))
        : null,
    },
    refundsDue: refundQueue.rows,
    refundsDueMore: Math.max(0, refundQueue.total - QUEUE),
    ...(cash && { cash }),
    ...(bills && { billsDue: bills.rows, billsDueMore: Math.max(0, bills.total - QUEUE) }),
    ...(wht && { whtDue: wht.rows, whtDueMore: Math.max(0, wht.total - QUEUE) }),
    ...(unmatched && { unmatched }),
    ...(transfers && { transfersToCheck: transfers }),
    ...(twice && { paidTwice: twice }),
  }
}
