import {
  type BankBalances,
  type CashTile,
  type Currency,
  Decimal,
  type LedgerBalance,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { MemberContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { consistentRead } from '@/db/consistent-read'
import { uuidList } from './rows'
import { signedText, toBalance } from './running'
import { booksStatuses, type Company } from './status'

// Bank balances and the overview's Cash (Finance slice 4 plan §5, decision 0073): each bank
// account's balance is the ledger balance of its own ledger account (0059) as at a day, naira at
// the rates the lines were booked at, adjusted at each revaluation (slice 7: `revaluedOn` says
// when), and the account's own money for a foreign one. Finance figures: Finance view, for the member's companies, never for a member
// limited to projects. Companies whose books haven't started are left out and named, never ₦0.

export type BankBalance = {
  collectionAccountId: string
  entityId: string
  archived: boolean
  currency: Currency | null
  ngn: Decimal
  amount: Decimal
  lastEntryOn: string | null
  /** A foreign account's latest revaluation on or before the day (slice 7); else null. */
  revaluedOn: string | null
  /** Money moved on it after that revaluation. */
  laterBooked: boolean
}

type Raw = {
  collection_account_id: string
  entity_id: string
  archived: boolean
  currency: Currency | null
  ngn: string
  amount: string
  last_on: string | null
  revalued_on: string | null
  later_booked: boolean
}

/**
 * The bank accounts of started companies with their ledger balances as at `on`, one grouped read
 * (each account's lines index-only on `journal_lines_account_date_idx`). `entityIds` null = every
 * company in the organization; `ids` narrows to some bank accounts.
 */
export async function bankBalances(
  tx: DbOrTx,
  q: {
    organizationId: string
    entityIds: readonly string[] | null
    on: string
    ids?: readonly string[]
  },
): Promise<BankBalance[]> {
  if (q.entityIds?.length === 0 || q.ids?.length === 0) return []
  const companies: SQL = q.entityIds ? sql`and a.entity_id in (${uuidList(q.entityIds)})` : sql``
  const asked: SQL = q.ids ? sql`and a.collection_account_id in (${uuidList(q.ids)})` : sql``
  // Each account's own sum (LATERAL), so it is an index-only range of the covering index rather
  // than a join over every line in the organization.
  const result = await tx.execute<Raw>(sql`
    select a.collection_account_id, a.entity_id, (ca.archived_at is not null) as archived,
      a.currency, s.ngn, s.amount, s.last_on, r.revalued_on,
      coalesce(r.later_booked, false) as later_booked
    from ledger_accounts a
    join books_settings b on b.organization_id = a.organization_id and b.entity_id = a.entity_id
      and b.started_at is not null
    join collection_accounts ca on ca.organization_id = a.organization_id
      and ca.id = a.collection_account_id
    cross join lateral (
      select coalesce(sum(l.debit - l.credit), 0)::text as ngn,
        coalesce(sum(l.currency_amount), 0)::text as amount, max(l.entry_date)::text as last_on
      from journal_lines l
      where l.organization_id = a.organization_id and l.entity_id = a.entity_id
        and l.account_id = a.id and l.entry_date <= ${q.on}
    ) s
    -- Slice 7: the latest run on or before the day that stored this account as a unit (its
    -- inputs; a run that found the account already at the rate counts too), and whether money
    -- moved on it since: a line with a currency amount dated after the run's day, or posted after
    -- the run's entry (a later entry number in the company), so a receipt dated on the run's day
    -- but recorded after it counts.
    left join lateral (
      select v.revalued_on::text as revalued_on, (
          exists (
            select 1 from journal_lines m
            where m.organization_id = a.organization_id and m.entity_id = a.entity_id
              and m.account_id = a.id and m.entry_date > v.revalued_on
              and m.entry_date <= ${q.on} and m.currency_amount <> 0
          ) or exists (
            select 1 from journal_entries e2
            join journal_lines m on m.organization_id = e2.organization_id and m.entry_id = e2.id
            where e2.organization_id = a.organization_id and e2.entity_id = a.entity_id
              and e2.number > v.entry_number and m.account_id = a.id
              and m.entry_date <= ${q.on} and m.currency_amount <> 0
          )
        ) as later_booked
      from (
        select run.revalued_on, je.number as entry_number
        from fx_revaluation_lines li
        join fx_revaluations run on run.organization_id = li.organization_id
          and run.id = li.revaluation_id
        join journal_entries je on je.organization_id = run.organization_id
          and je.entity_id = run.entity_id and je.source_id = run.id
          and je.source_type in ('fx_revaluation', 'opening_revaluation') and je.event = 'posted'
        where a.currency is not null
          and li.organization_id = a.organization_id
          and li.collection_account_id = a.collection_account_id
          and run.entity_id = a.entity_id and run.revalued_on <= ${q.on}
        order by run.revalued_on desc, je.number desc
        limit 1
      ) v
    ) r on true
    where a.organization_id = ${q.organizationId} and a.collection_account_id is not null
      ${companies} ${asked}
  `)
  return result.rows.map((r) => ({
    collectionAccountId: r.collection_account_id,
    entityId: r.entity_id,
    archived: r.archived,
    currency: r.currency,
    ngn: new Decimal(r.ngn),
    amount: new Decimal(r.amount),
    lastEntryOn: r.last_on,
    revaluedOn: r.revalued_on,
    laterBooked: r.later_booked,
  }))
}

type Scope = { organizationId: string; member: Pick<MemberContext, 'entityIds' | 'projectIds'> }

const asBalance = (b: BankBalance): LedgerBalance => toBalance(b.ngn, b.amount, b.currency)

/**
 * One bank account's ledger balance as at a past or present day (slice 14's balance check), or
 * null when it has no ledger account, its company's books haven't started, or it is outside the
 * member's companies (or the member is limited to projects), as `collectionAccountBalances`.
 */
export async function ledgerBalanceOn(
  tx: DbOrTx,
  q: Scope & { collectionAccountId: string; on: string },
): Promise<{ balance: LedgerBalance; lastEntryOn: string | null } | null> {
  if (q.member.projectIds !== null) return null
  const [b] = await bankBalances(tx, {
    organizationId: q.organizationId,
    entityIds: q.member.entityIds,
    on: q.on,
    ids: [q.collectionAccountId],
  })
  return b ? { balance: asBalance(b), lastEntryOn: b.lastEntryOn } : null
}

/**
 * Whether any company's books have started (owner Q1: the financial year is then fixed). With
 * `lock`, every books row is held FOR SHARE, so a start committing meanwhile is waited for and
 * seen, and one not yet begun waits for the caller.
 */
export async function anyBooksStarted(
  tx: DbOrTx,
  organizationId: string,
  options: { lock?: boolean } = {},
): Promise<boolean> {
  const result = await tx.execute<{ started: boolean }>(sql`
    select (started_at is not null) as started from books_settings
    where organization_id = ${organizationId}
    ${options.lock ? sql`for share` : sql``}
  `)
  return result.rows.some((r) => r.started)
}

type ScopedCompany = Company & { archived: boolean }

/** The companies in the member's scope (archived ones too: their books stay readable). */
async function companiesInScope(
  tx: DbOrTx,
  ctx: Scope,
  narrowTo?: string,
): Promise<ScopedCompany[]> {
  const limit = ctx.member.entityIds
  if (limit?.length === 0) return []
  const result = await tx.execute<ScopedCompany>(sql`
    select id, name, (archived_at is not null) as archived from entities
    where organization_id = ${ctx.organizationId}
      ${limit ? sql`and id in (${uuidList(limit)})` : sql``}
      ${narrowTo ? sql`and id = ${narrowTo}` : sql``}
    order by name
  `)
  return result.rows
}

/**
 * `finance.collectionAccounts.balances`: the asked bank accounts within the member's companies.
 * Ids outside scope or organization are left out; a member limited to projects gets none.
 */
export async function collectionAccountBalances(
  ctx: Scope & { db: DbOrTx },
  ids: readonly string[],
  on: string,
): Promise<BankBalances> {
  const none: BankBalances = { items: [], notStarted: [], companies: [], unfinished: [] }
  if (ctx.member.projectIds !== null) return none
  return consistentRead(ctx.db, async (tx) => {
    const limit = ctx.member.entityIds
    if (limit?.length === 0) return none
    const owners = await tx.execute<Company>(sql`
      select distinct e.id, e.name from collection_accounts ca
      join entities e on e.organization_id = ca.organization_id and e.id = ca.entity_id
      where ca.organization_id = ${ctx.organizationId} and ca.id in (${uuidList(ids)})
        ${limit ? sql`and ca.entity_id in (${uuidList(limit)})` : sql``}
      order by e.name
    `)
    const companies = owners.rows
    const statuses = await booksStatuses(tx, ctx.organizationId, companies)
    const started = companies.filter((c) => isStarted(statuses.get(c.id)?.state))
    // Every bank account of those companies, so their totals count what Cash counts.
    const all = await bankBalances(tx, {
      organizationId: ctx.organizationId,
      entityIds: started.map((c) => c.id),
      on,
    })
    const asked = new Set(ids)
    const totals = cashTotals(all)
    return {
      items: all
        .filter((b) => asked.has(b.collectionAccountId))
        .map((b) => ({
          collectionAccountId: b.collectionAccountId,
          balance: asBalance(b),
          lastEntryOn: b.lastEntryOn,
          revaluedOn: b.revaluedOn,
          laterBooked: b.laterBooked,
        })),
      notStarted: companies
        .filter((c) => !isStarted(statuses.get(c.id)?.state))
        .map((c) => ({ entityId: c.id, name: c.name })),
      companies: started.map((c) => {
        const e = totals.perEntity.get(c.id)
        return {
          entityId: c.id,
          amountNgn: signedText(e?.ngn ?? new Decimal(0)),
          accounts: e?.accounts ?? 0,
          byCurrency: currencyLines(e?.perCurrency ?? new Map()),
        }
      }),
      unfinished: unfinishedOf(started, statuses),
    }
  })
}

/** A currency's own money across accounts, and how its naira reads (ForeignCash). */
type CurrencyTotal = {
  amount: Decimal
  /** Every account in it was revalued: the earliest of their latest revaluations. */
  revaluedOn: string | null
  /** Some account was never revalued (then the naira is at booked rates). */
  unrevalued: boolean
  laterBooked: boolean
}

type Totals = { ngn: Decimal; accounts: number; perCurrency: Map<Currency, CurrencyTotal> }

const emptyTotals = (): Totals => ({ ngn: new Decimal(0), accounts: 0, perCurrency: new Map() })

function addCurrency(t: CurrencyTotal | undefined, b: BankBalance): CurrencyTotal {
  // An account holding nothing (in its money or in naira) says nothing about the rate the
  // currency's balance is at, so it never puts the total back to booked rates.
  if (b.amount.isZero() && b.ngn.isZero()) {
    return t ?? { amount: new Decimal(0), revaluedOn: null, unrevalued: false, laterBooked: false }
  }
  const amount = (t?.amount ?? new Decimal(0)).plus(b.amount)
  const unrevalued = (t?.unrevalued ?? false) || b.revaluedOn === null
  const days = [t?.revaluedOn, b.revaluedOn].filter((d): d is string => !!d)
  // ISO dates sort as text: the earliest first.
  const revaluedOn = days.sort()[0] ?? null
  // Accounts revalued on different days read as "later money at booked rates" from the earliest.
  const differs = t?.revaluedOn != null && b.revaluedOn !== null && t.revaluedOn !== b.revaluedOn
  return {
    amount,
    revaluedOn,
    unrevalued,
    laterBooked: (t?.laterBooked ?? false) || b.laterBooked || differs,
  }
}

function add(t: Totals, b: BankBalance): Totals {
  const perCurrency = new Map(t.perCurrency)
  if (b.currency) perCurrency.set(b.currency, addCurrency(perCurrency.get(b.currency), b))
  return { ngn: t.ngn.plus(b.ngn), accounts: t.accounts + 1, perCurrency }
}

/**
 * What Cash counts, in all and per company: an archived bank account still counts while it holds
 * money; an empty one is left out. Bank accounts' company totals use the same rule.
 */
function cashTotals(rows: readonly BankBalance[]) {
  const counted = rows.filter((b) => !b.archived || !b.ngn.isZero() || !b.amount.isZero())
  let all = emptyTotals()
  const perEntity = new Map<string, Totals>()
  for (const b of counted) {
    all = add(all, b)
    perEntity.set(b.entityId, add(perEntity.get(b.entityId) ?? emptyTotals(), b))
  }
  return { all, perEntity }
}

/** A foreign account holding nothing in its own money adds no line ("$0.00 at booked rates"). */
const currencyLines = (perCurrency: ReadonlyMap<Currency, CurrencyTotal>) =>
  [...perCurrency]
    .filter(([, t]) => !t.amount.isZero())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, t]) => ({
      currency,
      amount: signedText(t.amount),
      revaluedOn: t.unrevalued ? null : t.revaluedOn,
      laterBooked: !t.unrevalued && t.laterBooked,
    }))

function unfinishedOf(
  started: readonly Company[],
  statuses: Awaited<ReturnType<typeof booksStatuses>>,
) {
  return started.flatMap((c) => {
    const s = statuses.get(c.id)
    if (!s?.catchUp || (s.state !== 'posting' && s.state !== 'stopped')) return []
    return [
      {
        entityId: c.id,
        name: c.name,
        state: s.state,
        done: s.catchUp.done,
        total: s.catchUp.total,
      },
    ]
  })
}

const isStarted = (state: string | undefined) =>
  state === 'posting' || state === 'stopped' || state === 'ready'

/**
 * The overview's Cash (owner Q5): Σ the started companies' bank balances as at `on`, at booked
 * rates, with each foreign currency's own money and the companies behind it. Not-started
 * companies are left out and named; catching-up ones are in, and listed as unfinished. Undefined
 * (the tile is left out) when no company in scope has started, and for a member limited to
 * projects.
 */
export async function readCashTile(
  ctx: Scope & { db: DbOrTx },
  q: { entityId?: string; on: string },
): Promise<CashTile | undefined> {
  if (ctx.member.projectIds !== null) return undefined
  return consistentRead(ctx.db, (tx) => cashIn(tx, ctx, q))
}

async function cashIn(
  tx: DbOrTx,
  ctx: Scope,
  q: { entityId?: string; on: string },
): Promise<CashTile | undefined> {
  const companies = await companiesInScope(tx, ctx, q.entityId)
  const statuses = await booksStatuses(tx, ctx.organizationId, companies)
  const started = companies.filter((c) => isStarted(statuses.get(c.id)?.state))
  if (started.length === 0) return undefined
  const rows = await bankBalances(tx, {
    organizationId: ctx.organizationId,
    entityIds: started.map((c) => c.id),
    on: q.on,
  })
  const { all, perEntity } = cashTotals(rows)
  return {
    amountNgn: signedText(all.ngn),
    accounts: all.accounts,
    byCurrency: currencyLines(all.perCurrency),
    byEntity: q.entityId
      ? []
      : started
          .map((c) => ({ c, e: perEntity.get(c.id) ?? emptyTotals() }))
          .sort((a, b) => b.e.ngn.comparedTo(a.e.ngn) || a.c.name.localeCompare(b.c.name))
          .map(({ c, e }) => ({
            entityId: c.id,
            name: c.name,
            amountNgn: signedText(e.ngn),
            accounts: e.accounts,
          })),
    // An archived company that never started its books will never start them: not named.
    notStarted: companies
      .filter((c) => !c.archived && !isStarted(statuses.get(c.id)?.state))
      .map((c) => ({ entityId: c.id, name: c.name })),
    unfinished: unfinishedOf(started, statuses),
  }
}
