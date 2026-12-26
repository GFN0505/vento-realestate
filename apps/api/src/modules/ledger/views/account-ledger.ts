import {
  type AccountClass,
  type AccountLedger,
  type AccountLine,
  type accountLinesInput,
  type Currency,
  Decimal,
  journalRef,
  type LedgerEvent,
  type LedgerSource,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { DbOrTx } from '@/db/client'
import { consistentRead } from '@/db/consistent-read'
import { notFound } from '@/lib/errors'
import { companyInScopeForRead } from '../openings/round'
import { LINE_COLUMNS, LINE_JOINS, type LineRow, toEntryLine } from './entry'
import { assertPeriod, type ViewsCtx } from './journals'
import {
  type DayTotals,
  locatePage,
  runningBalances,
  signedText,
  sumBefore,
  toBalance,
} from './running'
import { type SourceKey, sourceRefs } from './sources'
import { booksStatus, type Company } from './status'
import {
  type Amounts,
  openingAndRoll,
  retainedEarningsId,
  rollKind,
  type YearRoll,
} from './year-roll'

// One account's lines in a company with running balances (Finance slice 4 plan §5, decision
// 0072). Ledger order is (entry date, JE number, line position). The cost of a page doesn't grow
// with its offset: each day's count and net come from one grouped, index-only pass over the
// period (`journal_lines_account_date_idx`, covering since 0098), which places the page on its
// days; only those days are joined to their entries. The balance before the page is the opening,
// plus the earlier days' net, plus the lines of the page's first day ahead of it. Every balance
// shown follows the trial balance's financial year roll (./year-roll), so the two always agree.

type Input = z.output<typeof accountLinesInput>

export type LedgerAccount = {
  id: string
  code: string
  name: string
  class: AccountClass
  currency: Currency | null
  on: boolean
}

/**
 * The account in this organization, as the company sees it. A bank account's own account belongs
 * to its company: asked from another company it's NOT_FOUND, as the company itself would be.
 */
export async function ledgerAccount(
  tx: DbOrTx,
  organizationId: string,
  company: Company,
  accountId: string,
): Promise<LedgerAccount & { activated: boolean }> {
  const result = await tx.execute<{
    id: string
    code: string
    name: string
    class: AccountClass
    currency: Currency | null
    entity_id: string | null
    activated: boolean
    off: boolean
  }>(sql`
    select a.id, a.code, a.name, a.class::text as class, a.currency, a.entity_id,
      (ac.account_id is not null) as activated, (ac.switched_off_at is not null) as off
    from ledger_accounts a
    left join ledger_account_companies ac on ac.organization_id = a.organization_id
      and ac.entity_id = ${company.id} and ac.account_id = a.id
    where a.organization_id = ${organizationId} and a.id = ${accountId}
  `)
  const a = result.rows[0]
  if (!a || (a.entity_id !== null && a.entity_id !== company.id)) throw notFound()
  return {
    id: a.id,
    code: a.code,
    name: a.name,
    class: a.class,
    currency: a.currency,
    on: a.activated && !a.off,
    activated: a.activated,
  }
}

/** The account's lines in a company: `l` is journal_lines. */
export const onAccount = (organizationId: string, entityId: string, accountId: string): SQL =>
  sql`l.organization_id = ${organizationId} and l.entity_id = ${entityId}
    and l.account_id = ${accountId}`

/** Each day of the period: count, net (debit − credit) and currency, index-only. */
export async function periodDays(
  tx: DbOrTx,
  where: SQL,
  from: string,
  to: string,
): Promise<DayTotals[]> {
  const result = await tx.execute<{
    day: string
    n: number
    dr: string
    cr: string
    cur: string
  }>(sql`
    select l.entry_date::text as day, count(*)::int as n, sum(l.debit)::text as dr,
      sum(l.credit)::text as cr, sum(l.currency_amount)::text as cur
    from journal_lines l
    where ${where} and l.entry_date >= ${from} and l.entry_date <= ${to}
    group by l.entry_date order by l.entry_date
  `)
  return result.rows.map((r) => {
    const debits = new Decimal(r.dr)
    const credits = new Decimal(r.cr)
    return {
      day: r.day,
      n: r.n,
      debits,
      credits,
      net: debits.minus(credits),
      currency: new Decimal(r.cur),
    }
  })
}

/** Σ net and currency of every line before `from`, index-only. */
export async function balanceBefore(tx: DbOrTx, where: SQL, from: string) {
  const result = await tx.execute<{ net: string; cur: string }>(sql`
    select coalesce(sum(l.debit - l.credit), 0)::text as net,
      coalesce(sum(l.currency_amount), 0)::text as cur
    from journal_lines l where ${where} and l.entry_date < ${from}
  `)
  const r = result.rows[0]
  return { net: new Decimal(r?.net ?? 0), currency: new Decimal(r?.cur ?? 0) }
}

/** Σ of the first `count` lines of one day in ledger order (the day only is joined). */
async function dayPrefix(tx: DbOrTx, where: SQL, day: string, count: number) {
  if (count === 0) return { net: new Decimal(0), currency: new Decimal(0) }
  const result = await tx.execute<{ net: string; cur: string }>(sql`
    select coalesce(sum(t.net), 0)::text as net, coalesce(sum(t.cur), 0)::text as cur
    from (
      select l.debit - l.credit as net, l.currency_amount as cur
      from journal_lines l
      join journal_entries e on e.organization_id = l.organization_id and e.id = l.entry_id
      where ${where} and l.entry_date = ${day}
      order by e.number, l.position limit ${count}
    ) t
  `)
  const r = result.rows[0]
  return { net: new Decimal(r?.net ?? 0), currency: new Decimal(r?.cur ?? 0) }
}

export type LedgerRow = LineRow & {
  line_id: string
  entry_id: string
  entry_date: string
  number: number
  description: string
  source_type: LedgerSource
  source_id: string
  event: LedgerEvent
}

/** The lines of days `fromDay`–`toDay` in ledger order, `skip` of the first day left out. */
export async function ledgerRows(
  tx: DbOrTx,
  where: SQL,
  days: { fromDay: string; toDay: string; skip: number; limit: number | null },
): Promise<LedgerRow[]> {
  const result = await tx.execute<LedgerRow>(sql`
    select l.id as line_id, l.entry_id, l.entry_date::text as entry_date, e.number,
      e.description, e.source_type::text as source_type, e.source_id, e.event::text as event,
      ${LINE_COLUMNS}
    from journal_lines l
    join journal_entries e on e.organization_id = l.organization_id and e.id = l.entry_id
    ${LINE_JOINS}
    where ${where} and l.entry_date >= ${days.fromDay} and l.entry_date <= ${days.toDay}
    order by l.entry_date, e.number, l.position
    ${days.limit === null ? sql`` : sql`limit ${days.limit}`} offset ${days.skip}
  `)
  return result.rows
}

/** The rows' entries' sources, one query per source type. */
export async function rowSources(tx: DbOrTx, organizationId: string, rows: readonly LedgerRow[]) {
  const seen = new Map<string, SourceKey>()
  for (const r of rows) {
    seen.set(r.entry_id, {
      entryId: r.entry_id,
      sourceType: r.source_type,
      sourceId: r.source_id,
      event: r.event,
    })
  }
  return sourceRefs(tx, organizationId, [...seen.values()])
}

/** Rows as lines with their balances after them; `ownBefore` is the own lines ahead of row 0. */
export function toAccountLines(
  rows: readonly LedgerRow[],
  sources: Awaited<ReturnType<typeof rowSources>>,
  ownBefore: Amounts,
  currency: Currency | null,
  roll: YearRoll,
): AccountLine[] {
  const balances = runningBalances(
    ownBefore,
    rows.map((r) => ({
      debit: r.debit,
      credit: r.credit,
      currencyAmount: r.currency_amount,
      shift: roll(r.entry_date),
    })),
    currency,
  )
  return rows.map((r, i) => {
    const line = toEntryLine(r)
    const source = sources.get(r.entry_id)
    const balance = balances[i]
    if (!source || !balance) throw new Error('ledger: an account line lost its source')
    return {
      lineId: r.line_id,
      entryId: r.entry_id,
      number: journalRef(r.number),
      entryDate: r.entry_date,
      description: r.description,
      source,
      debit: line.debit,
      credit: line.credit,
      currency: line.currency,
      currencyAmount: line.currencyAmount,
      fx: line.fx,
      sale: line.sale,
      project: line.project,
      memo: line.memo,
      balance,
    }
  })
}

export type LedgerSummary = {
  account: LedgerAccount
  /** The account's own lines before `from`, the year roll not applied. */
  ownBefore: Amounts
  /** The year roll's shift for the financial year a day falls in (decision 0072). */
  roll: YearRoll
  days: DayTotals[]
  total: number
  debits: Decimal
  credits: Decimal
}

/** The account, its opening and its days for the period: the reads every page and export share. */
export async function ledgerSummary(
  tx: DbOrTx,
  ctx: ViewsCtx,
  company: Company,
  input: { accountId: string; from: string; to: string },
): Promise<LedgerSummary & { where: SQL }> {
  const { activated, ...account } = await ledgerAccount(
    tx,
    ctx.organizationId,
    company,
    input.accountId,
  )
  const where = onAccount(ctx.organizationId, company.id, account.id)
  const retained = (await retainedEarningsId(tx, ctx.organizationId)) === account.id
  const kind = rollKind(account.class, retained)
  // Lines can only post to an account switched on in the company (journal_lines_account_fk);
  // retained earnings still carries earlier years' result, as the trial balance shows it.
  const days = activated ? await periodDays(tx, where, input.from, input.to) : []
  const zero = async () => ({ net: new Decimal(0), currency: new Decimal(0) })
  const { opening, roll } = await openingAndRoll(tx, {
    organizationId: ctx.organizationId,
    entityId: company.id,
    where,
    kind: activated || kind === 'retained' ? kind : 'none',
    from: input.from,
    to: input.to,
    days,
    plainBefore: activated ? (from) => balanceBefore(tx, where, from) : zero,
  })
  return {
    account,
    where,
    ownBefore: opening,
    roll,
    days,
    total: days.reduce((n, d) => n + d.n, 0),
    debits: days.reduce((sum, d) => sum.plus(d.debits), new Decimal(0)),
    credits: days.reduce((sum, d) => sum.plus(d.credits), new Decimal(0)),
  }
}

const plus = (a: Amounts, b: Amounts): Amounts => ({
  net: a.net.plus(b.net),
  currency: a.currency.plus(b.currency),
})

/** The opening as the trial balance shows it on `from`: own lines before it, the year rolled. */
export function openingOf(s: Pick<LedgerSummary, 'ownBefore' | 'roll'>, from: string): Amounts {
  return plus(s.ownBefore, s.roll(from))
}

/** The closing on `to`: own lines up to it, the year rolled. */
export function closingOf(s: Pick<LedgerSummary, 'ownBefore' | 'roll' | 'days'>, to: string) {
  return plus(plus(s.ownBefore, sumBefore(s.days, s.days.length)), s.roll(to))
}

/**
 * A page of the account's lines with running balances. NOT_FOUND for a company or account outside
 * scope or organization; BAD_REQUEST `period_order`. An account never on in the company is an
 * empty ledger with `on: false`.
 */
export async function accountLines(ctx: ViewsCtx, input: Input): Promise<AccountLedger> {
  assertPeriod(input.from, input.to)
  return consistentRead(ctx.db, async (tx) => {
    const company = await companyInScopeForRead(tx, ctx, input.entityId)
    const s = await ledgerSummary(tx, ctx, company, input)
    const offset = (input.page - 1) * input.pageSize
    const at = locatePage(s.days, offset, input.pageSize)
    const firstDay = s.days[at.first]
    const lastDay = s.days[at.last]
    let items: AccountLine[] = []
    let broughtForward: AccountLedger['broughtForward'] = null
    if (firstDay && lastDay) {
      const earlier = sumBefore(s.days, at.first)
      const prefix = await dayPrefix(tx, s.where, firstDay.day, at.skip)
      const before = plus(plus(s.ownBefore, earlier), prefix)
      // The line before the page: later on the page's first day, or the last of the day before.
      const previousDay = at.skip > 0 ? firstDay.day : s.days[at.first - 1]?.day
      if (offset > 0 && previousDay) {
        const forward = plus(before, s.roll(previousDay))
        broughtForward = {
          balance: toBalance(forward.net, forward.currency, s.account.currency),
          entryDate: previousDay,
        }
      }
      const rows = await ledgerRows(tx, s.where, {
        fromDay: firstDay.day,
        toDay: lastDay.day,
        skip: at.skip,
        limit: input.pageSize,
      })
      items = toAccountLines(
        rows,
        await rowSources(tx, ctx.organizationId, rows),
        before,
        s.account.currency,
        s.roll,
      )
    }
    const opening = openingOf(s, input.from)
    const closing = closingOf(s, input.to)
    return {
      items,
      page: input.page,
      pageSize: input.pageSize,
      total: s.total,
      account: s.account,
      from: input.from,
      to: input.to,
      opening: toBalance(opening.net, opening.currency, s.account.currency),
      closing: toBalance(closing.net, closing.currency, s.account.currency),
      broughtForward,
      debits: signedText(s.debits),
      credits: signedText(s.credits),
      books: await booksStatus(tx, ctx.organizationId, company),
    }
  })
}
