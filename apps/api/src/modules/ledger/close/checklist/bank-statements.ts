import {
  bankStatementsText,
  CLOSE_CHECK_TITLES,
  collectionAccountLabel,
  Decimal,
  dueDateText,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { bankBalances } from '../../views/balances'
import { movedPastEnd } from '../../views/moved'
import type { CheckResult, CheckScope, CloseCheckDef } from './registry'

// Bank statements at the close (Finance slice 14 plan §2 rule 14, spec item 4): each bank
// account of the company with a statement, against its latest statement ending on or before the
// span's last day. An account is open when its ledger on the statement's last day differs from
// the statement's closing balance (in the account's currency) plus what the books date after
// that day (a locked month's first open day, views/moved.ts), or when that statement ends
// before the span does ("Wema ··6789: last statement ends 25 Nov"). An account whose first
// statement is after the span has nothing to check yet, and an archived account is left out. The statements are read with SQL here
// (the ledger imports no other module, decision 0056).

const MAX_ROWS = 5

type Latest = {
  account_id: string
  kind: 'bank' | 'gateway'
  bank_name: string
  account_name: string
  account_number: string | null
  statement_id: string
  period_to: string
  closing: string
  currency: string
  to_match: number
}

async function latestOf(tx: DbOrTx, scope: CheckScope): Promise<Latest[]> {
  const r = await tx.execute<Latest>(sql`
    select a.id as account_id, a.kind::text as kind, a.bank_name, a.account_name,
      a.account_number, s.id as statement_id, s.period_to::text as period_to,
      s.closing_balance::text as closing, s.currency,
      (select count(*)::int from bank_statement_lines l
        where l.organization_id = s.organization_id and l.statement_id = s.id
          and l.direction = 'credit' and l.match is null
          and l.proposal <> 'before_start') as to_match
    from collection_accounts a
    cross join lateral (
      select x.* from bank_statements x
      where x.organization_id = a.organization_id and x.collection_account_id = a.id
        and x.period_to <= ${scope.span.through}
      order by x.period_to desc, x.created_at desc limit 1) s
    where a.organization_id = ${scope.organizationId} and a.entity_id = ${scope.entityId}
      and a.kind = 'bank' and a.archived_at is null
    order by a.bank_name, a.id`)
  return r.rows
}

async function bankStatements(tx: DbOrTx, scope: CheckScope): Promise<CheckResult> {
  const latest = await latestOf(tx, scope)
  const open: {
    label: string
    amount: string
    currency: string
    statementId: string
    toMatch: number
    differs: boolean
    short: boolean
  }[] = []
  // One balance read per distinct last day, not one per account.
  const balances = new Map<string, Decimal>()
  for (const on of new Set(latest.map((s) => s.period_to))) {
    const here = latest.filter((s) => s.period_to === on)
    const found = await bankBalances(tx, {
      organizationId: scope.organizationId,
      entityIds: [scope.entityId],
      on,
      ids: here.map((s) => s.account_id),
    })
    for (const b of found) {
      const s = here.find((x) => x.account_id === b.collectionAccountId)
      if (s) balances.set(s.statement_id, s.currency === 'NGN' ? b.ngn : b.amount)
    }
  }
  // What the books date after a statement's last day counts with it (a locked month).
  const moved = await movedPastEnd(
    tx,
    scope.organizationId,
    latest.map((s) => ({ accountId: s.account_id, on: s.period_to })),
  )
  for (const s of latest) {
    const ledger = balances.get(s.statement_id) ?? new Decimal(0)
    const later = moved.get(`${s.account_id}:${s.period_to}`)?.total ?? 0
    const difference = new Decimal(s.closing).minus(ledger).minus(later)
    const short = s.period_to < scope.span.through
    if (difference.isZero() && !short) continue
    const account = collectionAccountLabel({
      kind: s.kind,
      bankName: s.bank_name,
      accountName: s.account_name,
      accountNumber: s.account_number,
    })
    open.push({
      label: short ? `${account}: last statement ends ${dueDateText(s.period_to)}` : account,
      amount: difference.toFixed(2),
      currency: s.currency,
      statementId: s.statement_id,
      toMatch: s.to_match,
      differs: !difference.isZero(),
      short,
    })
  }
  const toMatch = open.reduce((n, o) => n + o.toMatch, 0)
  const [first] = open
  return {
    state: open.length === 0 ? 'done' : 'open',
    title: CLOSE_CHECK_TITLES.bank_statements,
    detail: bankStatementsText(scope.span.through, {
      differs: open.filter((o) => o.differs).length,
      short: open.filter((o) => o.short && !o.differs).length,
      toMatch,
    }),
    count: open.length,
    // Accounts may be in different currencies: no one total.
    amount: null,
    rows: open.slice(0, MAX_ROWS).map((o) => ({
      label: o.label,
      amount: o.amount,
      // In the account's own money: a pound account's difference is never shown as naira.
      ...(o.currency !== 'NGN' && { currency: o.currency }),
      subscriptionId: null,
    })),
    more: Math.max(0, open.length - MAX_ROWS),
    link: first ? { kind: 'bank_statement', statementId: first.statementId } : null,
  }
}

/** A company with at least one bank statement. */
async function hasStatements(tx: DbOrTx, scope: CheckScope): Promise<boolean> {
  const r = await tx.execute(sql`select 1 from bank_statements
    where organization_id = ${scope.organizationId} and entity_id = ${scope.entityId} limit 1`)
  return r.rows.length > 0
}

export const BANK_STATEMENTS_CHECK: CloseCheckDef = {
  key: 'bank_statements',
  feature: 'finance.bank_import',
  applies: hasStatements,
  run: bankStatements,
}
