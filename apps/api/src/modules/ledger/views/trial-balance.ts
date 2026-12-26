import {
  type AccountClass,
  type BooksStatus,
  type Currency,
  Decimal,
  type TrialBalance,
  type TrialBalanceAccount,
  trialBalanceFrom,
  type trialBalanceInput,
  yearStartOf,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { DbOrTx } from '@/db/client'
import { consistentRead } from '@/db/consistent-read'
import { logger } from '@/lib/logger'
import { companyInScopeForRead } from '../openings/round'
import type { ViewsCtx } from './journals'
import { signedText } from './running'
import { booksStatus, type Company } from './status'

// The trial balance as at a day (Finance slice 4 plan §5, decision 0072): one grouped pass over
// the company's lines up to `asAt` on the covering index, split by date into before the year,
// earlier in the year, and the period's debits and credits. The financial year rolls on read:
// income and costs open at zero at each year start, and earlier years' result joins the opening
// of the account the `retained_earnings` role maps to. Nothing is posted and the total never
// changes. Debits equal credits is checked here and never hidden.

type Input = Omit<z.output<typeof trialBalanceInput>, 'page' | 'pageSize'>

type Agg = {
  account_id: string
  before_year: string
  in_year: string
  debits: string
  credits: string
  currency_closing: string
}

type AccountFacts = {
  id: string
  code: string
  name: string
  class: AccountClass
  parent_id: string | null
  is_control: boolean
  currency: Currency | null
  /** Mapped to the opening balance equity role: its closing should be nil (close checklist). */
  opening_equity: boolean
}

export const RESULT_CLASSES: readonly AccountClass[] = ['income', 'expense']

const zero = () => new Decimal(0)

/** The organization's financial year start month (1–12): one for the whole group (0072). */
export async function financialYearStartMonth(tx: DbOrTx, organizationId: string) {
  const result = await tx.execute<{ m: number }>(sql`
    select financial_year_start_month as m from organizations where id = ${organizationId}
  `)
  return result.rows[0]?.m ?? 1
}

async function sums(tx: DbOrTx, org: string, entityId: string, p: Period): Promise<Agg[]> {
  const result = await tx.execute<Agg>(sql`
    select l.account_id,
      coalesce(sum(l.debit - l.credit) filter (where l.entry_date < ${p.yearStart}), 0)::text
        as before_year,
      coalesce(sum(l.debit - l.credit) filter (where l.entry_date >= ${p.yearStart}
        and l.entry_date < ${p.from}), 0)::text as in_year,
      coalesce(sum(l.debit) filter (where l.entry_date >= ${p.from}), 0)::text as debits,
      coalesce(sum(l.credit) filter (where l.entry_date >= ${p.from}), 0)::text as credits,
      sum(l.currency_amount)::text as currency_closing
    from journal_lines l
    where l.organization_id = ${org} and l.entity_id = ${entityId} and l.entry_date <= ${p.asAt}
    group by l.account_id
  `)
  return result.rows
}

/** The accounts with lines, and (show all) every account switched on in the company. */
async function accounts(
  tx: DbOrTx,
  org: string,
  entityId: string,
  ids: readonly string[],
  all: boolean,
): Promise<{ rows: AccountFacts[]; retainedId: string | null }> {
  const role = await tx.execute<{ account_id: string }>(sql`
    select account_id from ledger_posting_roles
    where organization_id = ${org} and role = 'retained_earnings'
  `)
  const retainedId = role.rows[0]?.account_id ?? null
  const wanted = [...ids, ...(retainedId ? [retainedId] : [])]
  const listed = wanted.length
    ? sql`a.id in (${sql.join(
        wanted.map((v) => sql`${v}::uuid`),
        sql`, `,
      )})`
    : sql`false`
  const on = all
    ? sql`or exists (select 1 from ledger_account_companies ac
        where ac.organization_id = a.organization_id and ac.entity_id = ${entityId}
          and ac.account_id = a.id and ac.switched_off_at is null)`
    : sql``
  const result = await tx.execute<AccountFacts>(sql`
    select a.id, a.code, a.name, a.class::text as class, a.parent_id, a.is_control, a.currency,
      exists (select 1 from ledger_posting_roles r where r.organization_id = a.organization_id
        and r.account_id = a.id and r.role = 'opening_balance_equity') as opening_equity
    from ledger_accounts a
    where a.organization_id = ${org} and (${listed} ${on})
    order by a.code
  `)
  return { rows: result.rows, retainedId }
}

type Period = { asAt: string; from: string; yearStart: string }

type Built = { rows: TrialBalanceAccount[]; totals: TrialBalance['totals']; balanced: boolean }

/** Opening, movement and closing per account, the year rolled, and the totals. */
export function buildRows(
  facts: readonly AccountFacts[],
  aggs: readonly Agg[],
  retainedId: string | null,
  show: Input['show'],
): Built {
  const byId = new Map(aggs.map((a) => [a.account_id, a]))
  let earlier = zero()
  for (const f of facts) {
    const a = byId.get(f.id)
    if (a && RESULT_CLASSES.includes(f.class)) earlier = earlier.plus(a.before_year)
  }
  const rows: TrialBalanceAccount[] = []
  const t = {
    openingDr: zero(),
    openingCr: zero(),
    debits: zero(),
    credits: zero(),
    closingDr: zero(),
    closingCr: zero(),
  }
  for (const f of facts) {
    const a = byId.get(f.id)
    const result = RESULT_CLASSES.includes(f.class)
    const isRetained = f.id === retainedId
    let opening = new Decimal(a?.in_year ?? 0)
    if (!result) opening = opening.plus(a?.before_year ?? 0)
    if (isRetained) opening = opening.plus(earlier)
    const debits = new Decimal(a?.debits ?? 0)
    const credits = new Decimal(a?.credits ?? 0)
    const closing = opening.plus(debits).minus(credits)
    const empty = opening.isZero() && debits.isZero() && credits.isZero() && closing.isZero()
    if (show === 'with_balance' && empty) continue
    t.openingDr = t.openingDr.plus(Decimal.max(opening, 0))
    t.openingCr = t.openingCr.plus(Decimal.max(opening.negated(), 0))
    t.debits = t.debits.plus(debits)
    t.credits = t.credits.plus(credits)
    t.closingDr = t.closingDr.plus(Decimal.max(closing, 0))
    t.closingCr = t.closingCr.plus(Decimal.max(closing.negated(), 0))
    rows.push({
      account: {
        id: f.id,
        code: f.code,
        name: f.name,
        class: f.class,
        parentId: f.parent_id,
        isControl: f.is_control,
        openingEquity: f.opening_equity,
      },
      opening: signedText(opening),
      debits: signedText(debits),
      credits: signedText(credits),
      closing: signedText(closing),
      earlierYears: isRetained ? signedText(earlier) : null,
      currencyClosing: f.currency
        ? { code: f.currency, amount: signedText(new Decimal(a?.currency_closing ?? 0)) }
        : null,
    })
  }
  const balanced =
    t.openingDr.eq(t.openingCr) && t.debits.eq(t.credits) && t.closingDr.eq(t.closingCr)
  const totals = {
    openingDr: signedText(t.openingDr),
    openingCr: signedText(t.openingCr),
    debits: signedText(t.debits),
    credits: signedText(t.credits),
    closingDr: signedText(t.closingDr),
    closingCr: signedText(t.closingCr),
  }
  return { rows, totals, balanced }
}

export type TrialBalanceRead = Built & {
  company: Company
  books: BooksStatus
  asAt: string
  from: string
  yearStart: string
}

/** Every row of the trial balance (the page and the export share it). */
export async function readTrialBalance(
  tx: DbOrTx,
  ctx: ViewsCtx,
  input: Input,
): Promise<TrialBalanceRead> {
  const company = await companyInScopeForRead(tx, ctx, input.entityId)
  const books = await booksStatus(tx, ctx.organizationId, company)
  const fy = await financialYearStartMonth(tx, ctx.organizationId)
  const yearStart = yearStartOf(input.asAt, fy)
  const from = trialBalanceFrom(input.asAt, input.period, fy, books.ledgerStartOn)
  const period = { asAt: input.asAt, from, yearStart }
  const base = { company, books, asAt: input.asAt, from, yearStart }
  // Nothing posts before the books start: no rows, only the status.
  if (books.state === 'not_started' || books.state === 'sent') {
    return { ...base, ...buildRows([], [], null, input.show) }
  }
  const aggs = await sums(tx, ctx.organizationId, company.id, period)
  const facts = await accounts(
    tx,
    ctx.organizationId,
    company.id,
    aggs.map((a) => a.account_id),
    input.show === 'all',
  )
  const built = buildRows(facts.rows, aggs, facts.retainedId, input.show)
  if (!built.balanced) {
    // 0090's guard makes this impossible; if it ever happens the page says so, and we hear of it.
    logger.error('ledger: trial balance does not balance', {
      organizationId: ctx.organizationId,
      entityId: company.id,
      asAt: input.asAt,
    })
  }
  return { ...base, ...built }
}

/** A page of the trial balance. NOT_FOUND for a company outside scope or organization. */
export async function trialBalance(
  ctx: ViewsCtx,
  input: z.output<typeof trialBalanceInput>,
): Promise<TrialBalance> {
  return consistentRead(ctx.db, async (tx) => {
    const tb = await readTrialBalance(tx, ctx, input)
    const offset = (input.page - 1) * input.pageSize
    return {
      items: tb.rows.slice(offset, offset + input.pageSize),
      page: input.page,
      pageSize: input.pageSize,
      total: tb.rows.length,
      companyName: tb.company.name,
      asAt: tb.asAt,
      from: tb.from,
      yearStart: tb.yearStart,
      totals: tb.totals,
      balanced: tb.balanced,
      books: tb.books,
    }
  })
}
