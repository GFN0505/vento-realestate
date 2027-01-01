import { Decimal } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'

// A bank statement's balance check against the ledger on its last day (Finance slice 14 plan §2
// rule 13) must also count what the statement holds but the books date later: a line in a
// locked month is posted on the first open day (rule 8 for receipts, rule 10 for bank items,
// owner §13 Q2), and a clearing journal may be dated after the bank's day. Per bank account and
// day: the account's statement lines on or before the day, matched with a posting dated after
// it, signed (money in +, money out −) in the account's currency. Raw SQL on the statement lines
// because the ledger imports no other module (decision 0056).

export type MovedPastEnd = {
  count: number
  /** Signed, in the account's currency. */
  total: string
  /** The earliest day they're posted on, or null. */
  on: string | null
}

export const NOTHING_MOVED: MovedPastEnd = { count: 0, total: '0.00', on: null }

/** By `${accountId}:${day}`. */
export async function movedPastEnd(
  db: DbOrTx,
  organizationId: string,
  pairs: readonly { accountId: string; on: string }[],
): Promise<Map<string, MovedPastEnd>> {
  const out = new Map<string, MovedPastEnd>()
  if (pairs.length === 0) return out
  const accounts = `{${pairs.map((p) => p.accountId).join(',')}}`
  const days = `{${pairs.map((p) => p.on).join(',')}}`
  const r = await db.execute<{
    account_id: string
    day: string
    n: number
    total: string
    first: string | null
  }>(sql`
    select p.account_id, p.day::text as day, count(l.id)::int as n,
      coalesce(sum(case when l.direction = 'credit' then l.amount else -l.amount end), 0)::text
        as total,
      min(l.posted_on)::text as first
    from unnest(${accounts}::uuid[], ${days}::date[]) as p(account_id, day)
    join bank_statement_lines l on l.organization_id = ${organizationId}
      and l.collection_account_id = p.account_id and l.line_on <= p.day and l.posted_on > p.day
      and l.match::text in ('receipt_recorded', 'bank_item', 'journal')
    group by p.account_id, p.day`)
  for (const x of r.rows) {
    out.set(`${x.account_id}:${x.day}`, {
      count: x.n,
      total: new Decimal(x.total).toFixed(2),
      on: x.first,
    })
  }
  return out
}
