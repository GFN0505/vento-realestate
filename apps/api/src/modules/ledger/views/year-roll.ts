import { type AccountClass, Decimal, yearStartOf } from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import type { DayTotals } from './running'
import { financialYearStartMonth, RESULT_CLASSES } from './trial-balance'

// The financial year roll on the account ledger (decision 0072), the same as the trial balance's
// so the two always agree. Nothing is posted: a balance shown on day d is the account's own lines
// up to d, plus a shift for the financial year d falls in.
// - Income and costs open at zero at each year start: the shift takes off every own line before
//   that year start.
// - The retained-earnings account adds the company's income and costs from before that year start.
// - Every other account: no shift.
// A period that crosses a year start therefore resets there: an income account's running balance
// drops to zero at the new year's first line, and retained earnings steps up by the closed year's
// result. Debits and credits are the lines' own; opening + debits − credits equals the closing
// only inside one financial year.

export type Amounts = { net: Decimal; currency: Decimal }

const zero = (): Amounts => ({ net: new Decimal(0), currency: new Decimal(0) })

/** The shift for the financial year a day falls in. */
export type YearRoll = (day: string) => Amounts

export const NO_ROLL: YearRoll = () => zero()

export type RollKind = 'result' | 'retained' | 'none'

export function rollKind(cls: AccountClass, isRetained: boolean): RollKind {
  if (RESULT_CLASSES.includes(cls)) return 'result'
  return isRetained ? 'retained' : 'none'
}

/** The account the organization's `retained_earnings` role maps to, if any. */
export async function retainedEarningsId(tx: DbOrTx, organizationId: string) {
  const result = await tx.execute<{ account_id: string }>(sql`
    select account_id from ledger_posting_roles
    where organization_id = ${organizationId} and role = 'retained_earnings'
  `)
  return result.rows[0]?.account_id ?? null
}

type Bucket = { year: number; net: Decimal; currency: Decimal }

/** Σ per financial year (labelled by the calendar year it starts in) of the lines matched. */
async function byYear(tx: DbOrTx, where: SQL, before: string, fy: number): Promise<Bucket[]> {
  const result = await tx.execute<{ y: number; net: string; cur: string }>(sql`
    select (extract(year from l.entry_date)::int
        - case when extract(month from l.entry_date)::int >= ${fy} then 0 else 1 end) as y,
      sum(l.debit - l.credit)::text as net, coalesce(sum(l.currency_amount), 0)::text as cur
    from journal_lines l
    where ${where} and l.entry_date < ${before}
    group by 1
  `)
  return result.rows.map((r) => ({
    year: Number(r.y),
    net: new Decimal(r.net),
    currency: new Decimal(r.cur),
  }))
}

const yearOf = (yearStart: string) => Number(yearStart.slice(0, 4))

/** Σ of the buckets for years before `yearStart`, plus the period days before it. */
function sumBeforeYear(buckets: readonly Bucket[], days: readonly DayTotals[], yearStart: string) {
  const out = zero()
  const y = yearOf(yearStart)
  for (const b of buckets) {
    if (b.year >= y) continue
    out.net = out.net.plus(b.net)
    out.currency = out.currency.plus(b.currency)
  }
  for (const d of days) {
    if (d.day >= yearStart) break
    out.net = out.net.plus(d.net)
    out.currency = out.currency.plus(d.currency)
  }
  return out
}

function memo(fy: number, shift: (yearStart: string) => Amounts): YearRoll {
  const seen = new Map<string, Amounts>()
  return (day) => {
    const ys = yearStartOf(day, fy)
    let s = seen.get(ys)
    if (!s) {
      s = shift(ys)
      seen.set(ys, s)
    }
    return s
  }
}

/**
 * The account's own lines before `from` (the plain opening) and its year roll for the period.
 * One grouped pass over the account's lines before `from` for an income or cost account; for
 * retained earnings, one more over the company's income and cost lines before the last year start.
 */
export async function openingAndRoll(
  tx: DbOrTx,
  q: {
    organizationId: string
    entityId: string
    where: SQL
    kind: RollKind
    from: string
    to: string
    days: readonly DayTotals[]
    plainBefore: (from: string) => Promise<Amounts>
  },
): Promise<{ opening: Amounts; roll: YearRoll }> {
  if (q.kind === 'none') return { opening: await q.plainBefore(q.from), roll: NO_ROLL }
  const fy = await financialYearStartMonth(tx, q.organizationId)
  if (q.kind === 'result') {
    const own = await byYear(tx, q.where, q.from, fy)
    const opening = own.reduce(
      (s, b) => ({ net: s.net.plus(b.net), currency: s.currency.plus(b.currency) }),
      zero(),
    )
    const roll = memo(fy, (ys) => {
      const before = sumBeforeYear(own, q.days, ys)
      return { net: before.net.negated(), currency: before.currency.negated() }
    })
    return { opening, roll }
  }
  const classes = sql.join(
    RESULT_CLASSES.map((c) => sql`${c}`),
    sql`, `,
  )
  const results = await byYear(
    tx,
    sql`l.organization_id = ${q.organizationId} and l.entity_id = ${q.entityId}
      and l.account_id in (select a.id from ledger_accounts a
        where a.organization_id = ${q.organizationId} and a.class::text in (${classes}))`,
    yearStartOf(q.to, fy),
    fy,
  )
  // Only the naira result moves retained earnings; income and cost accounts carry no currency.
  const roll = memo(fy, (ys) => ({
    net: sumBeforeYear(results, [], ys).net,
    currency: new Decimal(0),
  }))
  return { opening: await q.plainBefore(q.from), roll }
}
