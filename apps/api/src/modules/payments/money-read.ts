import {
  type Currency,
  Decimal,
  DUE_WINDOW_DAYS,
  type InstalmentStatus,
  overdueBucket,
  percentPaid,
  type ScheduleLine,
  type ScheduleVoidReason,
  type SubscriptionMoney,
  toMoneyString,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'

// The money read model (decision 0042, payments plan §2): the only way anyone reads what a
// subscription was paid. Batched queries per call, `today` (Lagos) passed in. "Counted" means a
// receipt that isn't reversed: held cash counts on the balance at once (spec *Large cash*).

const idList = (ids: readonly string[]) =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )

/** What a row has been paid: its counted allocations (receipts not reversed, held cash counts). */
export function paidOnRowSql(row: SQL): SQL<string> {
  return sql<string>`coalesce((select sum(a.amount) from receipt_allocations a
      join receipts rc on rc.organization_id = a.organization_id and rc.id = a.receipt_id
      where a.organization_id = ${row}.organization_id and a.schedule_row_id = ${row}.id
        and rc.status <> 'reversed'), 0)::numeric(14, 2)`
}

/**
 * What each row of the newest schedule version has been paid, for the subscriptions `which`
 * picks (a condition on `r`).
 */
function rowsWithPaidSql(which: SQL): SQL {
  return sql`
    select r.id, r.organization_id, r.subscription_id, r.position, r.kind::text as kind,
      r.instalment_number, r.label, r.due_on, r.amount, r.currency,
      r.voided_at is not null as voided, r.void_reason::text as void_reason,
      r.split_from_row_id is not null as part, ${paidOnRowSql(sql`r`)} as paid
    from schedule_rows r
    where ${which}
      and r.version = (select max(v.version) from schedule_rows v
        where v.organization_id = r.organization_id and v.subscription_id = r.subscription_id)`
}

/**
 * What one subscription (the alias `s`) has received, as a scalar SQL expression: counted
 * receipts on it, any schedule version. The sweep uses it to leave out an ended offer that took
 * money (it never lapses).
 */
export function receivedOnSql(s: SQL): SQL<string> {
  return sql<string>`coalesce((select sum(rc.amount) from receipts rc
      where rc.organization_id = ${s}.organization_id and rc.subscription_id = ${s}.id
        and rc.status <> 'reversed'), 0)::numeric(14, 2)`
}

/**
 * Whether one subscription's (the alias `s`) deposit row on its latest schedule is paid in full,
 * as a scalar SQL boolean: the same rule as `depositPaid` in `moneyOf`, for counting in SQL.
 */
export function depositPaidSql(s: SQL): SQL<boolean> {
  return sql<boolean>`exists (select 1 from schedule_rows r
      where r.organization_id = ${s}.organization_id and r.subscription_id = ${s}.id
        and r.kind = 'deposit' and r.voided_at is null
        and r.version = (select max(v.version) from schedule_rows v
          where v.organization_id = r.organization_id and v.subscription_id = r.subscription_id)
        and ${paidOnRowSql(sql`r`)} >= r.amount)`
}

/**
 * What each subscription has received: counted receipts on it, whatever the schedule version
 * and whether or not the sale has ended (a lapsed or cancelled sale's money is credit until
 * refunded). Only this organization's subscriptions come back, so another's id is simply absent.
 */
function receivedSql(organizationId: string, ids: readonly string[]): SQL {
  // Slice 7: an ended sale's refund (due, kept, refunded) rides the same query, so reading money
  // costs no extra round trip.
  return sql`
    select s.id as subscription_id, s.currency, ${receivedOnSql(sql`s`)} as received,
      coalesce((select sum(rc.amount) from receipts rc
        where rc.organization_id = s.organization_id and rc.subscription_id = s.id
          and rc.status = 'held'), 0)::numeric(14, 2) as held,
      rf.due as refund_due, rf.kept as refund_kept,
      case when rf.id is not null then coalesce((select sum(p.amount) from refund_payments p
        where p.organization_id = rf.organization_id and p.refund_id = rf.id), 0)::numeric(14, 2)
      end as refunded
    from subscriptions s
    left join refunds rf on rf.organization_id = s.organization_id and rf.subscription_id = s.id
    where s.organization_id = ${organizationId} and s.id in (${idList(ids)})`
}

type RefundTotals = { due: string; kept: string; refunded: string }

/** The money read's `refund`: null without one; what is left never below 0. */
function refundOf(r: RefundTotals | null): SubscriptionMoney['refund'] {
  if (!r) return null
  return {
    due: toMoneyString(r.due),
    kept: toMoneyString(r.kept),
    refunded: toMoneyString(r.refunded),
    outstanding: toMoneyString(Decimal.max(0, new Decimal(r.due).minus(r.refunded))),
  }
}

/**
 * A row's status in SQL, the twin of the shared `instalmentStatus` (parity test in
 * money-read.test.ts): void → paid → overdue → partially paid → due (within 7 days) → upcoming.
 */
export function instalmentStatusSql(
  row: { dueOn: SQL; amount: SQL; voided: SQL; paid: SQL },
  today: string,
): SQL<InstalmentStatus> {
  return sql<InstalmentStatus>`case
    when ${row.voided} then 'void'
    when ${row.paid} >= ${row.amount} then 'paid'
    when ${today}::date > ${row.dueOn} then 'overdue'
    when ${row.paid} > 0 then 'partially_paid'
    when ${today}::date + ${DUE_WINDOW_DAYS}::int >= ${row.dueOn} then 'due'
    else 'upcoming' end`
}

type PaidRow = {
  id: string
  subscription_id: string
  position: number
  kind: 'deposit' | 'charge' | 'instalment'
  instalment_number: number | null
  label: string
  due_on: string
  amount: string
  currency: Currency
  voided: boolean
  void_reason: ScheduleVoidReason | null
  part: boolean
  paid: string
  status: InstalmentStatus
}

async function paidRows(
  db: DbOrTx,
  organizationId: string,
  ids: readonly string[],
  today: string,
): Promise<PaidRow[]> {
  if (ids.length === 0) return []
  const status = instalmentStatusSql(
    { dueOn: sql`p.due_on`, amount: sql`p.amount`, voided: sql`p.voided`, paid: sql`p.paid` },
    today,
  )
  const which = sql`r.organization_id = ${organizationId} and r.subscription_id in (${idList(ids)})`
  const { rows } = await db.execute<PaidRow>(sql`
    with p as (${rowsWithPaidSql(which)})
    select p.id, p.subscription_id, p.position, p.kind, p.instalment_number, p.label,
      p.due_on::text as due_on, p.amount::text as amount, p.currency, p.voided, p.void_reason,
      p.part, p.paid::text as paid, ${status} as status
    from p order by p.subscription_id, p.position`)
  return rows
}

/**
 * What a subscription without live rows reads (a lapsed or ended sale): nothing owed; whatever
 * was received is credit until refunded.
 */
function emptyMoney(
  subscriptionId: string,
  currency: Currency,
  received: Decimal,
  held: string,
  refund: RefundTotals | null,
): SubscriptionMoney {
  return {
    subscriptionId,
    currency,
    contractTotal: '0.00',
    received: toMoneyString(received),
    balance: '0.00',
    // With a refund, what isn't kept is owed back as the refund: no credit is left.
    credit: refund ? '0.00' : toMoneyString(received),
    held: toMoneyString(held),
    percentPaid: 0,
    clearedPercentPaid: 0,
    depositAmount: '0.00',
    depositReceived: '0.00',
    depositPaid: false,
    nextDue: null,
    overdue: null,
    fullyPaid: false,
    refund: refundOf(refund),
  }
}

function moneyOf(
  subscriptionId: string,
  currency: Currency,
  totals: { received: string; held: string; refund: RefundTotals | null },
  rows: readonly PaidRow[],
  today: string,
): SubscriptionMoney {
  const received = new Decimal(totals.received)
  const live = rows.filter((r) => !r.voided)
  if (live.length === 0) {
    return emptyMoney(subscriptionId, currency, received, totals.held, totals.refund)
  }
  const total = live.reduce((s, r) => s.plus(r.amount), new Decimal(0))
  const allocated = live.reduce((s, r) => s.plus(r.paid), new Decimal(0))
  // Received but on no live row (overpaid, or awaiting allocation).
  const credit = Decimal.max(0, received.minus(allocated))
  const deposit = live.find((r) => r.kind === 'deposit')
  const owing = (r: PaidRow) => new Decimal(r.amount).minus(r.paid)
  const next = live.find((r) => r.status !== 'paid' && r.status !== 'overdue')
  const overdueRows = live.filter((r) => r.status === 'overdue')
  // The earliest due date (ageing's definition), whatever the rows' order on the schedule.
  const oldest = overdueRows.reduce<PaidRow | undefined>(
    (o, r) => (o === undefined || r.due_on < o.due_on ? r : o),
    undefined,
  )
  const fullyPaid = received.gte(total)
  return {
    subscriptionId,
    currency,
    contractTotal: toMoneyString(total),
    received: toMoneyString(received),
    balance: toMoneyString(Decimal.max(0, total.minus(received))),
    credit: totals.refund ? '0.00' : toMoneyString(credit),
    held: toMoneyString(totals.held),
    percentPaid: percentPaid(received.toFixed(2), total.toFixed(2)),
    // Held AML cash counts on the balance, never towards allocation (Sales slice 6, question 1).
    clearedPercentPaid: percentPaid(received.minus(totals.held).toFixed(2), total.toFixed(2)),
    depositAmount: deposit ? deposit.amount : '0.00',
    depositReceived: deposit ? deposit.paid : '0.00',
    depositPaid: deposit ? new Decimal(deposit.paid).gte(deposit.amount) : false,
    nextDue: next ? { dueOn: next.due_on, amount: toMoneyString(owing(next)) } : null,
    overdue: oldest
      ? {
          amount: toMoneyString(overdueRows.reduce((s, r) => s.plus(owing(r)), new Decimal(0))),
          oldestDueOn: oldest.due_on,
          ...overdueBucket(oldest.due_on, today),
        }
      : null,
    fullyPaid,
    refund: refundOf(totals.refund),
  }
}

/**
 * Money for these subscriptions, by id (in their currency). Ids of another organization are
 * simply absent. One query for the rows, whatever the number of subscriptions.
 */
export async function subscriptionMoney(
  db: DbOrTx,
  organizationId: string,
  subscriptions: readonly { id: string; currency: string }[],
  today: string,
): Promise<Map<string, SubscriptionMoney>> {
  const ids = subscriptions.map((s) => s.id)
  if (ids.length === 0) return new Map()
  const [rows, received] = await Promise.all([
    paidRows(db, organizationId, ids, today),
    receivedTotals(db, organizationId, ids),
  ])
  const bySub = new Map<string, PaidRow[]>()
  for (const r of rows) bySub.set(r.subscription_id, [...(bySub.get(r.subscription_id) ?? []), r])
  return new Map(
    received.map((s) => [
      s.subscription_id,
      moneyOf(
        s.subscription_id,
        s.currency,
        { received: s.received, held: s.held, refund: refundTotals(s) },
        bySub.get(s.subscription_id) ?? [],
        today,
      ),
    ]),
  )
}

type ReceivedRow = {
  subscription_id: string
  currency: Currency
  received: string
  held: string
  refund_due: string | null
  refund_kept: string | null
  refunded: string | null
}

const refundTotals = (r: ReceivedRow): RefundTotals | null =>
  r.refund_due !== null && r.refund_kept !== null
    ? { due: r.refund_due, kept: r.refund_kept, refunded: r.refunded ?? '0' }
    : null

async function receivedTotals(
  db: DbOrTx,
  organizationId: string,
  ids: readonly string[],
): Promise<ReceivedRow[]> {
  const { rows } = await db.execute<ReceivedRow>(
    sql`select subscription_id, currency, received::text as received, held::text as held,
        refund_due::text as refund_due, refund_kept::text as refund_kept, refunded::text as refunded
      from (${receivedSql(organizationId, ids)}) x`,
  )
  return rows
}

/**
 * One sale's money and its schedule lines from the same rows (one read of what each row was
 * paid), so a statement's summary and its table can never disagree. Null for another
 * organization's id.
 */
export async function moneyAndSchedule(
  db: DbOrTx,
  organizationId: string,
  subscriptionId: string,
  today: string,
): Promise<{ money: SubscriptionMoney; lines: ScheduleLine[] } | null> {
  const rows = await paidRows(db, organizationId, [subscriptionId], today)
  const [t] = await receivedTotals(db, organizationId, [subscriptionId])
  if (!t) return null
  return {
    money: moneyOf(t.subscription_id, t.currency, { ...t, refund: refundTotals(t) }, rows, today),
    lines: rows.map(lineOf),
  }
}

const lineOf = (r: PaidRow): ScheduleLine => ({
  id: r.id,
  position: r.position,
  kind: r.kind,
  instalmentNumber: r.instalment_number,
  label: r.label,
  dueOn: r.due_on,
  amount: r.amount,
  currency: r.currency,
  paid: r.paid,
  status: r.status,
  part: r.part,
  voidReason: r.void_reason,
})

/** The Payment plan card: every row of the newest version, with what was paid and its status. */
export async function scheduleOf(
  db: DbOrTx,
  organizationId: string,
  subscriptionId: string,
  today: string,
): Promise<ScheduleLine[]> {
  return (await paidRows(db, organizationId, [subscriptionId], today)).map(lineOf)
}

/**
 * `scheduleOf` for many subscriptions in one query (an import's opening positions), by id. Ids of
 * another organization, or without rows, are simply absent.
 */
export async function schedulesOf(
  db: DbOrTx,
  organizationId: string,
  subscriptionIds: readonly string[],
  today: string,
): Promise<Map<string, ScheduleLine[]>> {
  const out = new Map<string, ScheduleLine[]>()
  for (const r of await paidRows(db, organizationId, subscriptionIds, today)) {
    const lines = out.get(r.subscription_id) ?? []
    lines.push(lineOf(r))
    out.set(r.subscription_id, lines)
  }
  return out
}

/**
 * The rows of one subscription's (the alias `s`) newest version that read overdue, each with what
 * it was paid (`paid`), as a subquery: the same rows and the same status as `moneyOf`'s `overdue`.
 * `overdueSql` asks whether there is one; ageing (`ageing.ts`) sums them.
 */
export function overdueRowsSql(s: SQL, today: string): SQL {
  // Only live rows of the newest version already past due can be overdue: narrowing first means
  // the paid sum runs for those rows alone (the status below still decides, so this never changes
  // the answer). The version is found once per sale, and the date test is kept off the index
  // (`is true`): otherwise the planner ANDs in schedule_rows_due_idx, every row of the
  // organization due before today, once per sale (0.5 s at 2,000 sales).
  const which = sql`r.organization_id = ${s}.organization_id and r.subscription_id = ${s}.id
    and r.version = (select max(v.version) from schedule_rows v
      where v.organization_id = ${s}.organization_id and v.subscription_id = ${s}.id)
    and r.voided_at is null and (r.due_on < ${today}::date) is true`
  const status = instalmentStatusSql(
    { dueOn: sql`od.due_on`, amount: sql`od.amount`, voided: sql`od.voided`, paid: sql`od.paid` },
    today,
  )
  return sql`select od.due_on, od.amount, od.paid from (${rowsWithPaidSql(which)}) od
    where ${status} = 'overdue'`
}

/**
 * The rows of one subscription's (the alias `s`) newest version due from `today` to `today` + 7
 * (Finance slice 1, *Due this week*) with something left to pay, each with what it was paid
 * (`paid`), as a subquery: the twin of the shared `dueSoonOf`. A part-paid row is one of them.
 */
export function dueSoonRowsSql(s: SQL, today: string): SQL {
  // As overdueRowsSql: the version found once per sale, the date test kept off the index.
  const which = sql`r.organization_id = ${s}.organization_id and r.subscription_id = ${s}.id
    and r.version = (select max(v.version) from schedule_rows v
      where v.organization_id = ${s}.organization_id and v.subscription_id = ${s}.id)
    and r.voided_at is null
    and (r.due_on >= ${today}::date and r.due_on <= ${today}::date + ${DUE_WINDOW_DAYS}::int) is true`
  return sql`select ds.due_on, ds.amount, ds.paid from (${rowsWithPaidSql(which)}) ds
    where ds.paid < ds.amount`
}

/**
 * The earliest live row of one subscription's (the alias `s`) newest version due today or later
 * with something left to pay, however far off, as a scalar date (null when none).
 */
export function nextDueSql(s: SQL, today: string): SQL<string | null> {
  const which = sql`r.organization_id = ${s}.organization_id and r.subscription_id = ${s}.id
    and r.version = (select max(v.version) from schedule_rows v
      where v.organization_id = ${s}.organization_id and v.subscription_id = ${s}.id)
    and r.voided_at is null and (r.due_on >= ${today}::date) is true`
  return sql<string | null>`(select min(nd.due_on) from (${rowsWithPaidSql(which)}) nd
    where nd.paid < nd.amount)`
}

/**
 * Whether one subscription (the alias `s`) has a row of its newest version that reads overdue, by
 * the same rows and the same status as everything else (one rule): `moneyOf`'s `overdue` in SQL.
 */
export function overdueSql(s: SQL, today: string): SQL<boolean> {
  return sql<boolean>`exists (${overdueRowsSql(s, today)})`
}

/** "Overdue" for a list filter, correlated on `subscriptions`. */
export function subscriptionOverdueSql(today: string): SQL<boolean> {
  return overdueSql(sql`"subscriptions"`, today)
}

/**
 * Whether one subscription's (the alias `s`) cleared % paid is at least `percent` (a whole number
 * 1–100), as a scalar SQL boolean: `clearedPercentPaid >= percent` in `moneyOf`, exactly. Cleared
 * is counted receipts less held cash (recorded ones only); the total is the newest version's live
 * rows. (received − held) × 100 ≥ total × percent is the same as "rounded down ≥ percent" for a
 * whole percent, and 100 only when fully paid, as `percentPaid` caps 99 below it. Integer maths on
 * numeric: never a float.
 */
/** `percentPaid(paid, total) >= percent` on numerics, for a whole percent 1–100 (exact). */
export function paidAtLeastSql(paid: SQL, total: SQL, percent: number): SQL<boolean> {
  if (!Number.isInteger(percent) || percent < 1 || percent > 100) {
    throw new Error('paidAtLeastSql: percent must be a whole number from 1 to 100')
  }
  return sql<boolean>`(${total} > 0 and ${paid} * 100 >= ${total} * ${percent}::int)`
}

export function clearedPaidAtLeastSql(s: SQL, percent: number): SQL<boolean> {
  return sql<boolean>`(select ${paidAtLeastSql(sql`c.cleared`, sql`t.total`, percent)}
    from (select coalesce(sum(r.amount), 0) as total from schedule_rows r
        where r.organization_id = ${s}.organization_id and r.subscription_id = ${s}.id
          and r.voided_at is null
          -- Correlated on the sale, not the row: the newest version is found once per sale.
          and r.version = (select max(v.version) from schedule_rows v
            where v.organization_id = ${s}.organization_id and v.subscription_id = ${s}.id)) t,
      (select coalesce(sum(rc.amount), 0) as cleared from receipts rc
        where rc.organization_id = ${s}.organization_id and rc.subscription_id = ${s}.id
          and rc.status = 'recorded') c)`
}
