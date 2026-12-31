import { addDays, type LedgerEvent, type LedgerSource, REVERSAL_EVENTS } from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import type { LedgerKey } from '../sources/types'

// The catch-up's candidates (Finance slice 3 plan §6, decisions 0057 and 0064): every posting key
// of one company with no link yet. Once the books start, everything dated on or before the start
// has a `covered` link (cover.ts) and everything recorded since posts live, so what has no link is
// exactly what happened between the start date and the approval. One UNION ALL per source kind,
// each with its entry date and a rank (recorded and received 1, due 2, paid 3, reversed 4), in
// (entry date, rank, created at, id) order, so an original always comes before its reversal and a
// sale's receipts before its refund. `from` is a seek bound on the entry date (the catch-up's
// `catch_up_through`), pushed into each branch on its own date column: the anti-join alone is
// correct, the bound only keeps the read short. The runner reads these without any lock, up to
// 5,000 at a time (run.ts), so a scan never holds live postings back; a key that went stale
// meanwhile posts as `already`. Slice 6 note: a delivery here is dated up to the first open day,
// so the lock UI must refuse to lock while a catch-up is unfinished (plan §12).
// Goods received are dated as their builder dates them: never before the first open day (0063).
// So is Unmatched money in (Finance slice 12, decision 0089): never covered by the openings, it
// posts on the first open day on or after the day it was paid. Money in another currency builds
// `empty`, and is a candidate like any other key so it gets its link. Finance slice 13 (0092):
// Paystack's fee on each transaction whose fee is known (one still unknown waits for its
// settlement), dated its paid day, and each settlement, dated its day, both moved to the first
// open day; a fee after its transaction's receipt or queue row (rank 2), a settlement after both.
// Unmatched money in ranks 0, before the receipts of its day (a matched receipt debits it).

export type Candidate = LedgerKey & { entryDate: string }

export type CandidateScope = {
  organizationId: string
  entityId: string
  /** The books' start: the last day before them. */
  startOn: string
  lockedThrough: string | null
}

// Literals, not parameters: a bare parameter in a UNION has no type to resolve to.
const RANK = {
  // Finance slice 13 (plan §2 rule 9): Unmatched money in before any receipt of its day, so a
  // receipt matched from it finds the row's suspense entry already written (receipt-debit.ts
  // works the same answer out without it, so this keeps the ledger's order, not its figures).
  queued: sql.raw('0'),
  first: sql.raw('1'),
  due: sql.raw('2'),
  paid: sql.raw('3'),
  reversed: sql.raw('4'),
} as const

/** The days after the start and the lock: no entry is dated before the later of them. */
function floors(scope: CandidateScope): string[] {
  const after = [addDays(scope.startOn, 1)]
  if (scope.lockedThrough) after.push(addDays(scope.lockedThrough, 1))
  return after
}

/** The first day the books take, as `firstOpenDay` (books.ts) works it out, in SQL. */
function openFrom(scope: CandidateScope, day: SQL): SQL {
  return sql`greatest(${day}, ${sql.join(
    floors(scope).map((d) => sql`${d}::date`),
    sql`, `,
  )})`
}

/**
 * Each branch's own seek bound, so it reads only rows dated from `from` on its date index instead
 * of every row of the company (plan §6; the outer filter on the entry date stays exact). Goods
 * received are moved up to the floor, so below it every delivery qualifies and there is no bound.
 */
function bounds(scope: CandidateScope, from: string | null) {
  const none = sql``
  if (!from)
    return {
      receipt: none,
      reversal: none,
      ending: none,
      paid: none,
      grn: none,
      grnRev: none,
      unmatched: none,
      fee: none,
      settled: none,
    }
  const midnight = sql`(${from}::date::timestamp at time zone 'Africa/Lagos')`
  const aboveFloor = floors(scope).every((d) => from > d)
  return {
    receipt: sql`and r.received_on >= ${from}::date`,
    reversal: sql`and v.created_at >= ${midnight}`,
    ending: sql`and e.ended_on >= ${from}::date`,
    paid: sql`and p.paid_on >= ${from}::date`,
    grn: aboveFloor ? sql`and g.received_on >= ${from}::date` : none,
    grnRev: aboveFloor ? sql`and g.reversed_at >= ${midnight}` : none,
    unmatched: aboveFloor ? sql`and u.received_on >= ${from}::date` : none,
    fee: aboveFloor ? sql`and t.received_on >= ${from}::date` : none,
    settled: aboveFloor ? sql`and s.settled_on >= ${from}::date` : none,
  }
}

const lagos = (column: string) => sql.raw(`(${column} at time zone 'Africa/Lagos')::date`)

/** No link for the key under `events` (a reversal is one record either way). */
function unlinked(
  scope: CandidateScope,
  source: LedgerSource,
  id: SQL,
  events: readonly LedgerEvent[],
) {
  return sql`not exists (select 1 from posting_links l
    where l.organization_id = ${scope.organizationId} and l.source_type = ${source}::ledger_source
      and l.source_id = ${id} and l.event in (${sql.join(
        events.map((e) => sql`${e}::ledger_event`),
        sql`, `,
      )}))`
}

const REVERSED = REVERSAL_EVENTS

function union(scope: CandidateScope, from: string | null = null): SQL {
  const { organizationId: org, entityId } = scope
  const b = bounds(scope, from)
  return sql`
    select 'receipt' as source, r.id, 'recorded' as event, r.received_on as entry_date,
      ${RANK.first} as rank, r.created_at
    from receipts r
    where r.organization_id = ${org} and r.entity_id = ${entityId} and r.kind = 'receipt' ${b.receipt}
      and ${unlinked(scope, 'receipt', sql`r.id`, ['recorded'])}
    union all
    select 'receipt', r.id, 'reversed', ${lagos('v.created_at')}, ${RANK.reversed}, v.created_at
    from receipt_reversals v
    join receipts r on r.organization_id = v.organization_id and r.id = v.receipt_id
    where v.organization_id = ${org} and r.entity_id = ${entityId} and r.kind = 'receipt' ${b.reversal}
      and ${unlinked(scope, 'receipt', sql`r.id`, REVERSED)}
    union all
    select 'refund', f.id, 'due', e.ended_on, ${RANK.due}, f.created_at
    from refunds f
    join subscription_endings e on e.organization_id = f.organization_id and e.id = f.ending_id
    where f.organization_id = ${org} and f.entity_id = ${entityId} ${b.ending}
      and ${unlinked(scope, 'refund', sql`f.id`, ['due'])}
    union all
    select 'refund_payment', p.id, 'paid', p.paid_on, ${RANK.paid}, p.created_at
    from refund_payments p
    where p.organization_id = ${org} and p.entity_id = ${entityId} ${b.paid}
      and ${unlinked(scope, 'refund_payment', sql`p.id`, ['paid'])}
    union all
    select 'grn', g.id, 'received', ${openFrom(scope, sql`g.received_on`)}, ${RANK.first},
      g.created_at
    from goods_receipts g
    where g.organization_id = ${org} and g.entity_id = ${entityId} ${b.grn}
      and ${unlinked(scope, 'grn', sql`g.id`, ['received'])}
    union all
    select 'grn', g.id, 'reversed', ${openFrom(scope, lagos('g.reversed_at'))}, ${RANK.reversed},
      g.reversed_at
    from goods_receipts g
    where g.organization_id = ${org} and g.entity_id = ${entityId} and g.reversed_at is not null ${b.grnRev}
      and ${unlinked(scope, 'grn', sql`g.id`, REVERSED)}
    union all
    select 'unmatched_money', u.id, 'received', ${openFrom(scope, sql`u.received_on`)},
      ${RANK.queued}, u.created_at
    from unmatched_money u
    where u.organization_id = ${org} and u.entity_id = ${entityId} ${b.unmatched}
      and ${unlinked(scope, 'unmatched_money', sql`u.id`, ['received'])}
    union all
    select 'paystack_transaction', t.id, 'fee', ${openFrom(scope, sql`t.received_on`)},
      ${RANK.due}, t.created_at
    from paystack_transactions t
    where t.organization_id = ${org} and t.entity_id = ${entityId} and t.fees is not null ${b.fee}
      and ${unlinked(scope, 'paystack_transaction', sql`t.id`, ['fee'])}
    union all
    select 'paystack_settlement', s.id, 'settled', ${openFrom(scope, sql`s.settled_on`)},
      ${RANK.paid}, s.created_at
    from paystack_settlements s
    where s.organization_id = ${org} and s.entity_id = ${entityId} ${b.settled}
      and ${unlinked(scope, 'paystack_settlement', sql`s.id`, ['settled'])}
  `
}

type Row = { source: LedgerSource; id: string; event: LedgerEvent; entry_date: string }

/** The next `limit` keys in posting order, dated on or after `from` (null: no bound). */
export async function nextCandidates(
  tx: DbOrTx,
  scope: CandidateScope,
  from: string | null,
  limit: number,
): Promise<Candidate[]> {
  const result = await tx.execute<Row>(sql`
    select c.source, c.id, c.event, c.entry_date::text as entry_date
    from (${union(scope, from)}) c
    ${from ? sql`where c.entry_date >= ${from}::date` : sql``}
    order by c.entry_date, c.rank, c.created_at, c.id
    limit ${limit}
  `)
  return result.rows.map((r) => ({
    source: r.source,
    id: r.id,
    event: r.event,
    entryDate: r.entry_date,
  }))
}

/** How many keys are left to post: the approval's `catch_up_total` (PR 3) and the runner's own. */
export async function countCandidates(tx: DbOrTx, scope: CandidateScope): Promise<number> {
  const result = await tx.execute<{ n: number }>(
    sql`select count(*)::int as n from (${union(scope)}) c`,
  )
  return result.rows[0]?.n ?? 0
}
