import {
  type BalanceCheck,
  booksNotStartedWords,
  collectionAccountLabel,
  Decimal,
  hasPermission,
  type LatestStatements,
  type listStatementsInput,
  STATEMENT_TABS,
  type StatementDetail,
  type StatementQueue,
  type StatementRow,
  type StatementTab,
  type statementLinesInput,
  type statementQueueInput,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { notFound } from '@/lib/errors'
import { pageOffset, toPage } from '@/lib/paginate'
import { type BankBalance, bankBalances, movedPastEnd, NOTHING_MOVED } from '@/modules/ledger/seam'
import { accountInScope, companySql } from './access'
import { lineRows } from './line-rows'
import { continuityOf, statementBefore } from './preview'

// What Finance reads of statements (Finance slice 14 plan §7): the account's list, one statement
// with its tabs' counts and its balance check, a tab's lines, the latest statement per account
// (the account card), and the queue's statement share (Unmatched money in → Bank statements).
// Company data: a member limited to projects reaches none (NOT_FOUND or empty).

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>

/** A credit still to match: unmatched and after the books' start (the queue's rows). */
const TO_MATCH = sql.raw(
  `l.direction = 'credit' and l.match is null and l.proposal <> 'before_start'`,
)

/** Each tab's condition over `l` (plan §7 "Statement page"). */
const TAB: Readonly<Record<StatementTab, SQL>> = {
  exact: sql.raw(`l.match is null and l.proposal in ('already_recorded', 'settlement', 'exact')`),
  check: sql.raw(`l.match is null and l.proposal = 'check'`),
  unmatched: sql.raw(
    `l.match is null and l.direction = 'credit' and l.proposal in ('none', 'before_start')`,
  ),
  debits: sql.raw(`l.match is null and l.direction = 'debit'`),
  done: sql.raw(`l.match is not null`),
}

type RawStatement = {
  id: string
  entity_id: string
  company_name: string
  account_id: string
  kind: 'bank' | 'gateway'
  bank_name: string
  account_name: string
  account_number: string | null
  currency: StatementRow['account']['currency']
  period_from: string
  period_to: string
  lines: number
  left_out: number
  credits: string
  debits: string
  opening_balance: string | null
  closing_balance: string
  file_name: string
  imported_by: string
  imported_at: Date | string
  undo_until: Date | string
  undo_open: boolean
  matched: number
  to_match: number
}

const STATEMENT_SELECT = sql`
  select s.id, s.entity_id, e.name as company_name, a.id as account_id, a.kind::text as kind,
    a.bank_name, a.account_name, a.account_number, s.currency, s.period_from::text as period_from,
    s.period_to::text as period_to, s.lines, s.left_out, s.credits::text as credits,
    s.debits::text as debits, s.opening_balance::text as opening_balance,
    s.closing_balance::text as closing_balance, j.file_name, u.name as imported_by,
    j.imported_at, j.undo_until, (j.status = 'imported' and j.undo_until > now()) as undo_open,
    (select count(*)::int from bank_statement_lines l where l.organization_id = s.organization_id
      and l.statement_id = s.id and l.match is not null) as matched,
    (select count(*)::int from bank_statement_lines l where l.organization_id = s.organization_id
      and l.statement_id = s.id and ${TO_MATCH}) as to_match
  from bank_statements s
  join entities e on e.organization_id = s.organization_id and e.id = s.entity_id
  join collection_accounts a on a.organization_id = s.organization_id
    and a.id = s.collection_account_id
  join import_jobs j on j.organization_id = s.organization_id and j.id = s.import_job_id
  join users u on u.id = s.imported_by_user_id`

const iso = (v: Date | string) => new Date(v).toISOString()

function statementOf(r: RawStatement, canImport: boolean): StatementRow {
  return {
    id: r.id,
    account: {
      id: r.account_id,
      label: collectionAccountLabel({
        kind: r.kind,
        bankName: r.bank_name,
        accountName: r.account_name,
        accountNumber: r.account_number,
      }),
      currency: r.currency,
      company: { id: r.entity_id, name: r.company_name },
    },
    periodFrom: r.period_from,
    periodTo: r.period_to,
    lines: r.lines,
    leftOut: r.left_out,
    credits: r.credits,
    debits: r.debits,
    openingBalance: r.opening_balance,
    closingBalance: r.closing_balance,
    fileName: r.file_name,
    importedBy: r.imported_by,
    importedAt: iso(r.imported_at),
    undoUntil: iso(r.undo_until),
    canUndo: canImport && r.undo_open && r.matched === 0,
    toMatch: r.to_match,
  }
}

const canImport = (ctx: Pick<Ctx, 'member'>) =>
  hasPermission(ctx.member.permissions, 'finance', 'create')

export async function listStatements(ctx: Ctx, input: z.output<typeof listStatementsInput>) {
  const account = await accountInScope(ctx.db, ctx, input.collectionAccountId)
  const where = sql`where s.organization_id = ${ctx.organizationId}
    and s.collection_account_id = ${account.id}`
  const { limit, offset } = pageOffset(input)
  const rows = await ctx.db.execute<RawStatement>(sql`${STATEMENT_SELECT} ${where}
    order by s.period_to desc, s.created_at desc limit ${limit} offset ${offset}`)
  const total = await ctx.db.execute<{ n: number }>(
    sql`select count(*)::int as n from bank_statements s ${where}`,
  )
  return toPage(
    rows.rows.map((r) => statementOf(r, canImport(ctx))),
    input,
    total.rows[0]?.n ?? 0,
  )
}

async function statementRaw(db: DbOrTx, ctx: Ctx, id: string): Promise<RawStatement> {
  const scope = companySql(ctx, 's')
  if (scope === null) throw notFound()
  const r = await db.execute<RawStatement>(
    sql`${STATEMENT_SELECT} where s.organization_id = ${ctx.organizationId} and s.id = ${id} ${scope}`,
  )
  const s = r.rows[0]
  if (!s) throw notFound()
  return s
}

type Open = { count: number; total: string }
type Opens = { toMatch: Open; debitsOpen: Open }

/** Each statement's unmatched credits and open debits, in one query. */
async function opensOf(
  db: DbOrTx,
  organizationId: string,
  statementIds: readonly string[],
): Promise<Map<string, Opens>> {
  const out = new Map<string, Opens>()
  if (statementIds.length === 0) return out
  const r = await db.execute<{ id: string; c: number; ct: string; d: number; dt: string }>(sql`
    select l.statement_id as id, count(*) filter (where ${TO_MATCH})::int as c,
      coalesce(sum(l.amount) filter (where ${TO_MATCH}), 0)::text as ct,
      count(*) filter (where l.direction = 'debit' and l.match is null
        and l.proposal <> 'before_start')::int as d,
      coalesce(sum(l.amount) filter (where l.direction = 'debit' and l.match is null
        and l.proposal <> 'before_start'), 0)::text as dt
    from bank_statement_lines l
    where l.organization_id = ${organizationId}
      and l.statement_id = any(${`{${statementIds.join(',')}}`}::uuid[])
    group by l.statement_id`)
  const sum = (v: string | undefined) => new Decimal(v ?? 0).toFixed(2)
  for (const x of r.rows) {
    out.set(x.id, {
      toMatch: { count: x.c, total: sum(x.ct) },
      debitsOpen: { count: x.d, total: sum(x.dt) },
    })
  }
  return out
}

type Checked = Pick<
  RawStatement,
  'id' | 'account_id' | 'period_to' | 'closing_balance' | 'currency' | 'company_name' | 'entity_id'
>

/**
 * Each statement's closing against its account's ledger on its last day (plan §2 rule 13), in
 * the account's currency, by statement id. Only with `finance.ledger` and the books started.
 * One balance read per distinct last day (the account cards share one), one for the open lines.
 */
export async function balanceChecksOf(
  db: DbOrTx,
  ctx: Ctx,
  statements: readonly Checked[],
): Promise<Map<string, BalanceCheck>> {
  const out = new Map<string, BalanceCheck>()
  const words = (s: Checked) => ({
    state: 'unavailable' as const,
    words: booksNotStartedWords(s.company_name),
  })
  if (!ctx.features.has('finance.ledger') || ctx.member.projectIds !== null) {
    for (const s of statements) out.set(s.id, words(s))
    return out
  }
  const byDay = new Map<string, Checked[]>()
  for (const s of statements) byDay.set(s.period_to, [...(byDay.get(s.period_to) ?? []), s])
  const balances = new Map<string, BankBalance>()
  for (const [on, group] of byDay) {
    const found = await bankBalances(db, {
      organizationId: ctx.organizationId,
      entityIds: ctx.member.entityIds,
      on,
      ids: [...new Set(group.map((s) => s.account_id))],
    })
    for (const b of found) balances.set(`${b.collectionAccountId}:${on}`, b)
  }
  const moved = await movedPastEnd(
    db,
    ctx.organizationId,
    statements.map((s) => ({ accountId: s.account_id, on: s.period_to })),
  )
  const opens = await opensOf(
    db,
    ctx.organizationId,
    statements.map((s) => s.id),
  )
  const none: Opens = {
    toMatch: { count: 0, total: '0.00' },
    debitsOpen: { count: 0, total: '0.00' },
  }
  for (const s of statements) {
    const b = balances.get(`${s.account_id}:${s.period_to}`)
    if (!b) {
      out.set(s.id, words(s))
      continue
    }
    const amount = s.currency === 'NGN' ? b.ngn : b.amount
    const later = moved.get(`${s.account_id}:${s.period_to}`) ?? NOTHING_MOVED
    const difference = new Decimal(s.closing_balance).minus(amount).minus(later.total)
    out.set(s.id, {
      state: difference.isZero() ? 'agrees' : 'differs',
      currency: s.currency,
      statement: s.closing_balance,
      ledger: new Decimal(amount).toFixed(2),
      difference: difference.toFixed(2),
      moved: later,
      ...(opens.get(s.id) ?? none),
    })
  }
  return out
}

async function balanceCheckOf(db: DbOrTx, ctx: Ctx, s: Checked): Promise<BalanceCheck> {
  const found = (await balanceChecksOf(db, ctx, [s])).get(s.id)
  if (!found) throw new Error('a balance check for every statement')
  return found
}

export async function getStatement(ctx: Ctx, input: { id: string }): Promise<StatementDetail> {
  const s = await statementRaw(ctx.db, ctx, input.id)
  const counts = await ctx.db.execute<Record<StatementTab, number>>(sql`
    select ${sql.join(
      STATEMENT_TABS.map(
        (t) => sql`count(*) filter (where ${TAB[t]})::int as ${sql.identifier(t)}`,
      ),
      sql`, `,
    )}
    from bank_statement_lines l
    where l.organization_id = ${ctx.organizationId} and l.statement_id = ${s.id}`)
  const exact = await ctx.db.execute<{ n: number; total: string }>(sql`
    select count(*)::int as n, coalesce(sum(l.amount), 0)::text as total
    from bank_statement_lines l
    where l.organization_id = ${ctx.organizationId} and l.statement_id = ${s.id}
      and l.currency = 'NGN' and ${TAB.exact}`)
  const last = await statementBefore(ctx.db, ctx.organizationId, s.account_id, s.period_from, s.id)
  const c = counts.rows[0]
  return {
    statement: statementOf(s, canImport(ctx)),
    balanceCheck: await balanceCheckOf(ctx.db, ctx, s),
    counts: Object.fromEntries(STATEMENT_TABS.map((t) => [t, c?.[t] ?? 0])) as Record<
      StatementTab,
      number
    >,
    exact: {
      count: exact.rows[0]?.n ?? 0,
      total: new Decimal(exact.rows[0]?.total ?? 0).toFixed(2),
    },
    continuity: continuityOf(s.opening_balance, last),
  }
}

export async function statementLines(ctx: Ctx, input: z.output<typeof statementLinesInput>) {
  const s = await statementRaw(ctx.db, ctx, input.statementId)
  const where = sql`where l.organization_id = ${ctx.organizationId} and l.statement_id = ${s.id}
    and ${TAB[input.tab]}`
  const { limit, offset } = pageOffset(input)
  const rows = await lineRows(
    ctx.db,
    ctx.organizationId,
    sql`${where} order by l.line_on, l.row_number limit ${limit} offset ${offset}`,
  )
  const total = await ctx.db.execute<{ n: number }>(
    sql`select count(*)::int as n from bank_statement_lines l ${where}`,
  )
  return toPage(
    rows.map(({ account: _a, ...line }) => line),
    input,
    total.rows[0]?.n ?? 0,
  )
}

/** The latest statement per bank account in the member's companies (the account cards). */
export async function latestStatements(
  ctx: Ctx,
  input: { entityId?: string },
): Promise<LatestStatements> {
  const scope = companySql(ctx, 's')
  if (scope === null) return { items: [] }
  const only = input.entityId ? sql`and s.entity_id = ${input.entityId}` : sql``
  const r = await ctx.db.execute<RawStatement>(sql`
    select * from (${STATEMENT_SELECT}
      where s.organization_id = ${ctx.organizationId} ${scope} ${only}
        and s.id = (select x.id from bank_statements x
          where x.organization_id = s.organization_id
            and x.collection_account_id = s.collection_account_id
          order by x.period_to desc, x.created_at desc limit 1)) t
    order by t.account_id`)
  const checks = await balanceChecksOf(ctx.db, ctx, r.rows)
  const items = r.rows.map((s) => ({
    collectionAccountId: s.account_id,
    statementId: s.id,
    periodTo: s.period_to,
    balanceCheck: checks.get(s.id) ?? {
      state: 'unavailable' as const,
      words: booksNotStartedWords(s.company_name),
    },
  }))
  return { items }
}

/** Unmatched money in → Bank statements: credits to match (or matched), oldest first. */
export async function statementQueue(
  ctx: Ctx,
  input: z.output<typeof statementQueueInput>,
): Promise<StatementQueue> {
  const scope = companySql(ctx, 'l')
  if (scope === null) return { ...toPage([], input, 0), naira: '0.00' }
  const only = input.entityId ? sql`and l.entity_id = ${input.entityId}` : sql``
  const state =
    input.status === 'open' ? TO_MATCH : sql.raw(`l.direction = 'credit' and l.match is not null`)
  const where = sql`where l.organization_id = ${ctx.organizationId} ${scope} ${only} and ${state}`
  const { limit, offset } = pageOffset(input)
  const items = await lineRows(
    ctx.db,
    ctx.organizationId,
    sql`${where} order by l.line_on, l.id limit ${limit} offset ${offset}`,
  )
  const sums = await ctx.db.execute<{ n: number; naira: string }>(sql`
    select count(*)::int as n,
      coalesce(sum(l.amount) filter (where l.currency = 'NGN'), 0)::text as naira
    from bank_statement_lines l ${where}`)
  const x = sums.rows[0]
  return { ...toPage(items, input, x?.n ?? 0), naira: new Decimal(x?.naira ?? 0).toFixed(2) }
}

/** Home's count of statement credits to match, with the naira sum (the queue item). */
export async function statementQueueHome(
  ctx: Ctx,
  input: { entityId?: string },
): Promise<{ count: number; naira: string } | null> {
  const scope = companySql(ctx, 'l')
  if (scope === null) return null
  const only = input.entityId ? sql`and l.entity_id = ${input.entityId}` : sql``
  const r = await ctx.db.execute<{ n: number; naira: string }>(sql`
    select count(*)::int as n,
      coalesce(sum(l.amount) filter (where l.currency = 'NGN'), 0)::text as naira
    from bank_statement_lines l
    where l.organization_id = ${ctx.organizationId} ${scope} ${only} and ${TO_MATCH}`)
  const x = r.rows[0]
  if (!x || x.n === 0) return null
  return { count: x.n, naira: new Decimal(x.naira).toFixed(2) }
}
