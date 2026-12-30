import {
  accountTail,
  addDays,
  creditNoteRef,
  Decimal,
  dueState,
  hasPermission,
  journalRef,
  monthKeyOf,
  monthStart,
  type NigerianState,
  periodLabel,
  type RemittanceRow,
  type TaxesMonth,
  type taxesInput,
  toMoneyString,
  type WhtPeriod,
  whtAuthorityLabel,
  whtDueWords,
} from '@vento/shared'
import { and, asc, eq, isNull, type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { entityScope } from '@/access/entity-scope'
import type { DbOrTx } from '@/db/client'
import { entities } from '@/db/schema'
import { notFound } from '@/lib/errors'
import { booksStatuses, type Company, companyInScopeForRead } from '@/modules/ledger/seam'
import { PAYMENT_REVERSE_ACTION, PAYMENT_TARGET } from '../bills/approvals-keys'
import { isLive } from '../bills/scope'
import { type DueReader, dueReader } from './due'
import { COVERED_BY, periodBounds } from './scope'

// The Taxes month (Finance slice 10 plan §5 "The period read"; decision 0085): per company in
// scope and authority, the month's WHT withheld on live payments, remitted (covered by a live
// remittance item) and left, with the due date from the rule, its remittances and the earlier
// months still to remit. Worked out from payments and items, never stored. One grouped query each
// for the periods, the remittances and the earlier months, across the companies; the partial
// index `bill_payments_wht_open_idx` keeps them to payments with WHT.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>
type Input = z.output<typeof taxesInput>
const MAX_COMPANIES = 50
const MAX_EARLIER = 12

/** The payment's one authority, from any of its WHT lines with an amount. */
const AUTHORITY_OF = sql.raw(`join lateral (
    select w.authority::text as authority, w.authority_state
    from bill_payment_wht w
    where w.organization_id = p.organization_id and w.payment_id = p.id and w.amount > 0
    limit 1
  ) wa on true`)

const idList = (companies: readonly Company[]): SQL =>
  sql.join(
    companies.map((c) => sql`${c.id}::uuid`),
    sql`, `,
  )

/** The companies the page shows: the one asked for, or every live one in scope. */
async function companiesOf(
  tx: DbOrTx,
  ctx: Ctx,
  entityId: string | undefined,
): Promise<(Company & { archived: boolean })[]> {
  if (ctx.member.projectIds !== null) throw notFound()
  if (entityId) {
    const c = await companyInScopeForRead(tx, ctx, entityId)
    return [{ id: c.id, name: c.name, archived: c.archived }]
  }
  return tx
    .select({ id: entities.id, name: entities.name, archived: sql<boolean>`false` })
    .from(entities)
    .where(
      and(
        eq(entities.organizationId, ctx.organizationId),
        isNull(entities.archivedAt),
        entityScope(ctx.member, entities.id),
      ),
    )
    .orderBy(asc(entities.name), asc(entities.id))
    .limit(MAX_COMPANIES)
}

export type OpenMonth = { entity_id: string; month: string }

/**
 * The three sums a company's WHT left is worked out from (Finance slice 10 plan §9 "Perf"): all
 * its payments' WHT, less the reversed payments' (few, read through the reversals), less what
 * was remitted. Exact because a remittance covers live payments of its own month only (0115)
 * and a covered payment is never reversed (0085), so per month remitted ≤ live and they differ
 * exactly when something is left. The first sum reads the partial index alone
 * (`bill_payments_wht_open_idx` carries the amount), with no per-payment lookup.
 * PR 4 (0086): leave out reversed remittances.
 */
function sums(org: string, companies: readonly Company[], before: string | null, grouped: boolean) {
  const until = before ? sql`and p.paid_on < ${before}::date` : sql``
  const untilR = before ? sql`and r.period_month < ${before}::date` : sql``
  const month = grouped ? sql`date_trunc('month', p.paid_on)::date` : sql`null::date`
  const monthR = grouped ? sql`r.period_month` : sql`null::date`
  const ids = idList(companies)
  return sql`
    paid as (
      select p.entity_id, ${month} as month, sum(p.wht_amount) as wht
      from bill_payments p
      where p.organization_id = ${org} and p.entity_id in (${ids}) and p.wht_amount > 0 ${until}
      group by 1, 2
    ), gone as (
      select p.entity_id, ${month} as month, sum(p.wht_amount) as wht
      from bill_payment_reversals v
      join bill_payments p on p.organization_id = v.organization_id and p.id = v.payment_id
      where v.organization_id = ${org} and p.entity_id in (${ids}) and p.wht_amount > 0 ${until}
      group by 1, 2
    ), remitted as (
      select r.entity_id, ${monthR} as month, sum(r.amount) as amount
      from wht_remittances r
      where r.organization_id = ${org} and r.entity_id in (${ids}) ${untilR}
      group by 1, 2
    )`
}

/**
 * Per company, the months with WHT left to remit (before `before`, when given), newest first.
 * Every month remitted, as most are, shows in the totals alone (left ≥ 0 each month, so a nil
 * total is nil everywhere); only then are the months grouped.
 */
export function openMonthsQuery(org: string, companies: readonly Company[], before: string | null) {
  return sql`
    with ${sums(org, companies, before, true)}
    select paid.entity_id, paid.month::text as month
    from paid
    left join gone on gone.entity_id = paid.entity_id and gone.month = paid.month
    left join remitted on remitted.entity_id = paid.entity_id and remitted.month = paid.month
    where paid.wht - coalesce(gone.wht, 0) > coalesce(remitted.amount, 0)
    order by paid.month desc`
}

/** The companies with any WHT left (before `before`), from the totals. */
export function leftQuery(org: string, companies: readonly Company[], before: string | null) {
  return sql`
    with ${sums(org, companies, before, false)}
    select paid.entity_id,
      (paid.wht - coalesce(gone.wht, 0) - coalesce(remitted.amount, 0))::text as left
    from paid
    left join gone on gone.entity_id = paid.entity_id
    left join remitted on remitted.entity_id = paid.entity_id`
}

export async function openMonths(
  tx: DbOrTx,
  org: string,
  companies: readonly Company[],
  before: string | null,
): Promise<OpenMonth[]> {
  if (companies.length === 0) return []
  const totals = await tx.execute<{ entity_id: string; left: string }>(
    leftQuery(org, companies, before),
  )
  const open = companies.filter((c) =>
    totals.rows.some((r) => r.entity_id === c.id && new Decimal(r.left).gt(0)),
  )
  if (open.length === 0) return []
  const result = await tx.execute<OpenMonth>(openMonthsQuery(org, open, before))
  return result.rows
}

/** The month with the earliest WHT left to remit, else last month. */
async function defaultMonth(tx: DbOrTx, org: string, companies: readonly Company[], today: string) {
  const lastMonth = monthKeyOf(addDays(monthStart(monthKeyOf(today)), -1))
  const open = await openMonths(tx, org, companies, null)
  const first = open.at(-1)?.month
  return first ? monthKeyOf(first) : lastMonth
}

type PeriodRow = {
  entity_id: string
  authority: 'nrs' | 'state'
  authority_state: NigerianState | null
  withheld: string
  remitted: string
  payments: number
  left_count: number
  vendors: number
  waiting: number
}

async function periodRows(tx: DbOrTx, org: string, companies: readonly Company[], from: string) {
  const { to } = periodBounds({ month: monthKeyOf(from) })
  const result = await tx.execute<PeriodRow>(sql`
    select p.entity_id, wa.authority, wa.authority_state,
      sum(p.wht_amount)::text as withheld,
      coalesce(sum(p.wht_amount) filter (where cov.remittance_id is not null), 0)::text as remitted,
      count(*)::int as payments,
      (count(*) filter (where cov.remittance_id is null))::int as left_count,
      count(distinct p.vendor_id)::int as vendors,
      (count(*) filter (where q.id is not null))::int as waiting
    from bill_payments p
    ${AUTHORITY_OF}
    ${COVERED_BY}
    left join approval_requests q on q.organization_id = p.organization_id
      and q.action_key = ${PAYMENT_REVERSE_ACTION} and q.subject_type = ${PAYMENT_TARGET}
      and q.subject_id = p.id and q.status = 'pending'
    where p.organization_id = ${org} and p.entity_id in (${idList(companies)})
      and p.wht_amount > 0 and p.paid_on >= ${from}::date and p.paid_on < ${to}::date
      and ${isLive('p.id')}
    group by p.entity_id, wa.authority, wa.authority_state
    order by wa.authority, wa.authority_state nulls first`)
  return result.rows
}

type RemittanceRaw = {
  id: string
  entity_id: string
  authority: 'nrs' | 'state'
  authority_state: NigerianState | null
  paid_on: string
  reference: string
  amount: string
  payment_count: number
  bank_name: string
  account_number: string
  entry_id: string | null
  entry_number: number | null
  recorded_by: string
  notes: number
  first: number | null
  last: number | null
  emailed: number
  queued: number
  no_email: number
  failed: number
}

/** The month's remittances, oldest first, with their credit notes' counts (one grouped read). */
async function remittanceRows(
  tx: DbOrTx,
  org: string,
  companies: readonly Company[],
  from: string,
) {
  const result = await tx.execute<RemittanceRaw>(sql`
    select r.id, r.entity_id, r.authority::text as authority, r.authority_state,
      r.paid_on::text, r.reference, r.amount::text, r.payment_count,
      a.bank_name, a.account_number, j.id as entry_id, j.number as entry_number,
      u.name as recorded_by,
      coalesce(n.notes, 0)::int as notes, n.first, n.last,
      coalesce(n.emailed, 0)::int as emailed, coalesce(n.queued, 0)::int as queued,
      coalesce(n.no_email, 0)::int as no_email, coalesce(n.failed, 0)::int as failed
    from wht_remittances r
    join collection_accounts a on a.organization_id = r.organization_id
      and a.id = r.collection_account_id
    join users u on u.id = r.recorded_by_user_id
    left join posting_links l on l.organization_id = r.organization_id
      and l.source_type = 'wht_remittance' and l.source_id = r.id and l.event = 'paid'
      and l.outcome = 'posted'
    left join journal_entries j on j.organization_id = l.organization_id and j.id = l.entry_id
    left join lateral (
      select count(*) as notes, min(c.number) as first, max(c.number) as last,
        count(*) filter (where c.email_status = 'sent') as emailed,
        count(*) filter (where c.email_status = 'queued') as queued,
        count(*) filter (where c.email_status = 'no_email') as no_email,
        count(*) filter (where c.email_status = 'failed') as failed
      from wht_credit_notes c
      where c.organization_id = r.organization_id and c.remittance_id = r.id
    ) n on true
    where r.organization_id = ${org} and r.entity_id in (${idList(companies)})
      and r.period_month = ${from}::date
    order by r.paid_on, r.created_at, r.id`)
  return result.rows
}

type EarlierRow = {
  entity_id: string
  month: string
  authority: 'nrs' | 'state'
  authority_state: NigerianState | null
  left: string
}

/**
 * Months before `from` with WHT left, per company and authority: the open months first (by
 * sums), then the detail over those months' payments only, newest MAX_EARLIER per company.
 */
async function earlierRows(tx: DbOrTx, org: string, companies: readonly Company[], from: string) {
  const open = await openMonths(tx, org, companies, from)
  const kept = new Map<string, number>()
  const months = open.filter((m) => {
    const n = (kept.get(m.entity_id) ?? 0) + 1
    kept.set(m.entity_id, n)
    return n <= MAX_EARLIER
  })
  if (months.length === 0) return []
  const ranges = sql.join(
    months.map(
      (m) =>
        sql`(p.entity_id = ${m.entity_id}::uuid and p.paid_on >= ${m.month}::date
          and p.paid_on < (${m.month}::date + interval '1 month')::date)`,
    ),
    sql` or `,
  )
  const result = await tx.execute<EarlierRow>(sql`
    select p.entity_id, date_trunc('month', p.paid_on)::date::text as month,
      wa.authority, wa.authority_state, sum(p.wht_amount)::text as left
    from bill_payments p
    ${AUTHORITY_OF}
    ${COVERED_BY}
    where p.organization_id = ${org} and p.wht_amount > 0 and (${ranges})
      and ${isLive('p.id')} and cov.remittance_id is null
    group by p.entity_id, 2, wa.authority, wa.authority_state`)
  return result.rows
}

function remittanceOf(r: RemittanceRaw): RemittanceRow {
  return {
    id: r.id,
    paidOn: r.paid_on,
    reference: r.reference,
    amount: r.amount,
    paymentCount: r.payment_count,
    account: `${r.bank_name} ${accountTail(r.account_number)}`,
    entry:
      r.entry_id && r.entry_number !== null
        ? { id: r.entry_id, number: journalRef(Number(r.entry_number)) }
        : null,
    recordedBy: r.recorded_by,
    creditNotes: {
      count: r.notes,
      first: r.first === null ? '' : creditNoteRef(Number(r.first)),
      last: r.last === null ? '' : creditNoteRef(Number(r.last)),
      emailed: r.emailed,
      queued: r.queued,
      noEmail: r.no_email,
      failed: r.failed,
    },
    // PR 4 (decision 0086) reads the reversal.
    reversal: null,
  }
}

const sameAuthority = (
  a: { authority: string; authority_state: string | null },
  b: { authority: string; authority_state: string | null },
) => a.authority === b.authority && a.authority_state === b.authority_state

async function periodOfRow(
  ctx: Ctx,
  due: DueReader,
  row: PeriodRow,
  from: string,
  remittances: readonly RemittanceRaw[],
  today: string,
  archived: boolean,
): Promise<{ period: WhtPeriod; verified: boolean }> {
  const left = new Decimal(row.withheld).minus(row.remitted)
  const own = remittances.filter((r) => r.entity_id === row.entity_id && sameAuthority(r, row))
  const lastOn = own.reduce<string | null>((m, r) => (m && m > r.paid_on ? m : r.paid_on), null)
  const d = await due(row.authority, from)
  const s = dueState(d.dueOn, today, left.toFixed(2), lastOn)
  const perms = ctx.member.permissions
  return {
    verified: d.verified,
    period: {
      key: {
        entityId: row.entity_id,
        month: monthKeyOf(from),
        authority: row.authority,
        state: row.authority_state,
      },
      authorityLabel: whtAuthorityLabel(row.authority, row.authority_state),
      withheld: toMoneyString(row.withheld),
      remitted: toMoneyString(row.remitted),
      left: toMoneyString(left),
      paymentCount: row.payments,
      leftCount: row.left_count,
      vendors: row.vendors,
      dueOn: d.dueOn,
      dueWords: d.missing ?? whtDueWords(s, d.dueOn, lastOn),
      state: s.state,
      daysLate: s.state === 'remitted_late' ? s.days : null,
      remittances: own.slice(-20).map(remittanceOf),
      reversalsWaiting: row.waiting,
      can: {
        // An archived company's WHT stays readable; recording against it is refused.
        remit: !archived && left.gt(0) && hasPermission(perms, 'finance', 'create'),
        export: hasPermission(perms, 'finance', 'export'),
        email: own.length > 0 && hasPermission(perms, 'finance', 'create'),
        reverse: own.length > 0 && hasPermission(perms, 'finance', 'edit'),
      },
    },
  }
}

async function earlierOf(
  due: DueReader,
  rows: readonly EarlierRow[],
  entityId: string,
  today: string,
): Promise<TaxesMonth['companies'][number]['earlier']> {
  const months = new Map<string, { left: Decimal; overdue: boolean }>()
  for (const r of rows.filter((x) => x.entity_id === entityId)) {
    const d = await due(r.authority, r.month)
    const m = months.get(r.month) ?? { left: new Decimal(0), overdue: false }
    m.left = m.left.plus(r.left)
    m.overdue = m.overdue || (d.dueOn !== null && today > d.dueOn)
    months.set(r.month, m)
  }
  return [...months.entries()]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .slice(0, MAX_EARLIER)
    .map(([month, m]) => ({
      month: monthKeyOf(month),
      label: periodLabel(month),
      leftNgn: toMoneyString(m.left),
      overdue: m.overdue,
    }))
}

/** `taxes.month`. NOT_FOUND for a company out of scope or a member limited to projects. */
export async function readTaxesMonth(ctx: Ctx, input: Input, today: string): Promise<TaxesMonth> {
  const tx = ctx.db
  const org = ctx.organizationId
  const companies = await companiesOf(tx, ctx, input.entityId)
  const month = input.month ?? (await defaultMonth(tx, org, companies, today))
  const from = monthStart(month)
  const due = dueReader(tx)
  const [rows, remittances, earlier] =
    companies.length === 0
      ? [[], [], []]
      : [
          await periodRows(tx, org, companies, from),
          await remittanceRows(tx, org, companies, from),
          await earlierRows(tx, org, companies, from),
        ]
  let verified = true
  const books = await booksStatuses(tx, org, companies)
  const out: TaxesMonth['companies'] = []
  for (const c of companies) {
    const periods: WhtPeriod[] = []
    for (const row of rows.filter((r) => r.entity_id === c.id)) {
      const p = await periodOfRow(ctx, due, row, from, remittances, today, c.archived)
      verified &&= p.verified
      periods.push(p.period)
    }
    const status = books.get(c.id)
    if (!status) throw new Error('taxes: no books status for the company')
    out.push({
      entityId: c.id,
      name: c.name,
      books: status,
      periods,
      earlier: await earlierOf(due, earlier, c.id, today),
    })
  }
  return { month, label: periodLabel(from), today, companies: out, verified }
}
