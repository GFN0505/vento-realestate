import {
  type Currency,
  Decimal,
  DUE_WINDOW_DAYS,
  type InstalmentStatus,
  overdueBucket,
  percentPaid,
  type ScheduleLine,
  type SubscriptionMoney,
  toMoneyString,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'

// The money read model (decision 0042, payments plan §2): the only way anyone reads what a
// subscription was paid. One batched query per call, `today` (Lagos) passed in. Receipts arrive
// in payments PR 4: until then `paid` is the zero CTE below, which PR 4 replaces with counted
// allocations (receipts not reversed; held cash counts) and credit.

/**
 * What each live row of the newest schedule version has been paid. The one place PR 4 changes:
 * `sum(a.amount)` of allocations whose receipt isn't reversed.
 */
function rowsWithPaidSql(organizationId: string, ids: readonly string[]): SQL {
  return sql`
    select r.id, r.subscription_id, r.position, r.kind::text as kind, r.instalment_number,
      r.label, r.due_on::text as due_on, r.amount, r.currency, r.voided_at is not null as voided,
      0::numeric(14, 2) as paid
    from schedule_rows r
    where r.organization_id = ${organizationId}
      and r.subscription_id in (${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})
      and r.version = (select max(v.version) from schedule_rows v
        where v.organization_id = r.organization_id and v.subscription_id = r.subscription_id)`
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
    { dueOn: sql`p.due_on::date`, amount: sql`p.amount`, voided: sql`p.voided`, paid: sql`p.paid` },
    today,
  )
  const { rows } = await db.execute<PaidRow>(sql`
    with p as (${rowsWithPaidSql(organizationId, ids)})
    select p.id, p.subscription_id, p.position, p.kind, p.instalment_number, p.label, p.due_on,
      p.amount::text as amount, p.currency, p.voided, p.paid::text as paid, ${status} as status
    from p order by p.subscription_id, p.position`)
  return rows
}

/** What a subscription without live rows reads (a lapsed offer): nothing owed, nothing paid. */
function emptyMoney(subscriptionId: string, currency: Currency): SubscriptionMoney {
  return {
    subscriptionId,
    currency,
    contractTotal: '0.00',
    received: '0.00',
    balance: '0.00',
    credit: '0.00',
    percentPaid: 0,
    depositAmount: '0.00',
    depositReceived: '0.00',
    depositPaid: false,
    nextDue: null,
    overdue: null,
    fullyPaid: false,
  }
}

function moneyOf(
  subscriptionId: string,
  currency: Currency,
  rows: readonly PaidRow[],
  today: string,
): SubscriptionMoney {
  const live = rows.filter((r) => !r.voided)
  if (live.length === 0) return emptyMoney(subscriptionId, currency)
  const total = live.reduce((s, r) => s.plus(r.amount), new Decimal(0))
  const allocated = live.reduce((s, r) => s.plus(r.paid), new Decimal(0))
  // Credit (receipts not allocated to a row) arrives with receipts in PR 4.
  const credit = new Decimal(0)
  const received = allocated.plus(credit)
  const deposit = live.find((r) => r.kind === 'deposit')
  const owing = (r: PaidRow) => new Decimal(r.amount).minus(r.paid)
  const next = live.find((r) => r.status !== 'paid' && r.status !== 'overdue')
  const overdueRows = live.filter((r) => r.status === 'overdue')
  const oldest = overdueRows[0]
  const fullyPaid = received.gte(total)
  return {
    subscriptionId,
    currency,
    contractTotal: toMoneyString(total),
    received: toMoneyString(received),
    balance: toMoneyString(Decimal.max(0, total.minus(received))),
    credit: toMoneyString(credit),
    percentPaid: percentPaid(received.toFixed(2), total.toFixed(2)),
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
  const rows = await paidRows(
    db,
    organizationId,
    subscriptions.map((s) => s.id),
    today,
  )
  const bySub = new Map<string, PaidRow[]>()
  for (const r of rows) bySub.set(r.subscription_id, [...(bySub.get(r.subscription_id) ?? []), r])
  return new Map(
    // The column's check keeps currency to the four codes.
    subscriptions.map((s) => [
      s.id,
      moneyOf(s.id, s.currency as Currency, bySub.get(s.id) ?? [], today),
    ]),
  )
}

/** The Payment plan card: every row of the newest version, with what was paid and its status. */
export async function scheduleOf(
  db: DbOrTx,
  organizationId: string,
  subscriptionId: string,
  today: string,
): Promise<ScheduleLine[]> {
  const rows = await paidRows(db, organizationId, [subscriptionId], today)
  return rows.map((r) => ({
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
  }))
}

/**
 * "Overdue" for a list filter, correlated on `subscriptions`: a live row of the newest version
 * past its date and not paid in full. PR 4 swaps the zero for counted allocations.
 */
export function subscriptionOverdueSql(today: string): SQL<boolean> {
  return sql<boolean>`exists (select 1 from schedule_rows od
    where od.organization_id = "subscriptions"."organization_id"
      and od.subscription_id = "subscriptions"."id"
      and od.voided_at is null and od.due_on < ${today}::date
      and od.version = (select max(v.version) from schedule_rows v
        where v.organization_id = od.organization_id and v.subscription_id = od.subscription_id)
      and 0 < od.amount)`
}
