import { lagosTodayIso, REVERSAL_EVENTS } from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import type { Books } from '../books'
import { readLink } from '../links'

// Where a receipt's money comes from on its debit side (Finance slice 13 plan §2 rule 9, decision
// 0093). A receipt a person recorded, or Paystack made, debits its bank or gateway. A receipt
// matched from Unmatched money in takes money that is already in the books:
//   - the row posted Dr gateway / Cr suspense: the receipt debits suspense (2290);
//   - the row was paid on or before the books' start (`covered`): its cash is inside the opening
//     balances, so the receipt debits opening balance equity (3200, owner §13 Q1), which the
//     close checklist shows until the accountant moves it;
//   - a row made by reversing a Paystack receipt (owner, 31 Dec 2026): that reversal credited
//     suspense, or was itself inside the opening balances.
// The link is read when there is one. Without one (the catch-up hasn't reached the row or the
// reversal yet, which is only possible while the books started in this transaction or the
// catch-up runs) the same rule cover.ts applies is worked out from the books, so the answer never
// depends on the order the catch-up posts in.

/**
 * The Lagos day a queue row's money was last put in the queue: the day Paystack was paid, or the
 * latest reversal of a receipt that took it from the row (matched from it, or the reversed
 * receipt the row was made for), or of a journal that cleared it (slice 14), if later. A (re-)match is never dated before it, and the close
 * checklist counts a row from it, so suspense agrees with the open rows every day. `u` is the
 * unmatched_money alias.
 */
export function queuedOnSql(u: string): SQL {
  const day = (column: string) => `(${column} at time zone 'Africa/Lagos')::date`
  return sql.raw(`greatest(${u}.received_on,
    (select ${day('v.created_at')} from receipt_reversals v
      where v.organization_id = ${u}.organization_id and v.receipt_id = ${u}.reversed_receipt_id),
    (select max(${day('v.created_at')}) from receipts r
      join receipt_reversals v on v.organization_id = r.organization_id and v.receipt_id = r.id
      where r.organization_id = ${u}.organization_id and r.unmatched_money_id = ${u}.id),
    (select max(rv.entry_date) from journal_drafts d
      join journal_entries rv on rv.organization_id = d.organization_id
        and rv.reverses_entry_id = d.entry_id
      where d.organization_id = ${u}.organization_id and d.clears_unmatched_money_id = ${u}.id))`)
}

/** A queue row's queued day (queuedOnSql), read alone. */
export async function queuedOn(
  tx: DbOrTx,
  organizationId: string,
  unmatchedId: string,
): Promise<string> {
  const result = await tx.execute<{ on: string }>(sql`select ${queuedOnSql('u')}::text as on
    from unmatched_money u where u.organization_id = ${organizationId} and u.id = ${unmatchedId}`)
  const on = result.rows[0]?.on
  if (!on) throw new Error('ledger: no such unmatched money')
  return on
}

export type ReceiptDebit =
  | { bank: string }
  | { role: 'suspense' }
  | { role: 'opening_balance_equity' }

/** A queue row as far as where its money sits. */
type QueueRow = {
  unmatched_id: string
  received_on: string
  reversed_receipt_id: string | null
  reversed_at: string | Date | null
}

const ROW = sql`u.id as unmatched_id, u.received_on::text as received_on, u.reversed_receipt_id,
  (select v.created_at from receipt_reversals v
    where v.organization_id = u.organization_id and v.receipt_id = u.reversed_receipt_id)
    as reversed_at`

const REVERSED = REVERSAL_EVENTS

/** Inside the opening balances: on or before the books' start. */
const covered = (books: Books, day: string) =>
  books.ledgerStartOn !== null && day <= books.ledgerStartOn

export type QueueMoneyIn = 'suspense' | 'opening_equity'

async function moneyIn(
  tx: DbOrTx,
  organizationId: string,
  row: QueueRow,
  books: Books,
): Promise<QueueMoneyIn> {
  if (row.reversed_receipt_id) {
    const link = await readLink(tx, organizationId, 'receipt', row.reversed_receipt_id, REVERSED)
    if (link) return link.outcome === 'covered' ? 'opening_equity' : 'suspense'
    const day = row.reversed_at ? lagosTodayIso(new Date(row.reversed_at)) : row.received_on
    return covered(books, day) ? 'opening_equity' : 'suspense'
  }
  const link = await readLink(tx, organizationId, 'unmatched_money', row.unmatched_id, ['received'])
  if (link?.outcome === 'empty') {
    // Foreign money posts nothing and is never matched (resolve refuses it): a bug if reached.
    throw new Error('ledger: a matched receipt names money that posted nothing')
  }
  if (link) return link.outcome === 'covered' ? 'opening_equity' : 'suspense'
  return covered(books, row.received_on) ? 'opening_equity' : 'suspense'
}

/**
 * Where a queue row's money sits now, for the match preview and the receipt source: suspense, or
 * the opening balances. The caller has the company's books (started).
 */
export async function queueMoneyIn(
  tx: DbOrTx,
  organizationId: string,
  unmatchedId: string,
  books: Books,
): Promise<QueueMoneyIn> {
  const result = await tx.execute<QueueRow>(sql`select ${ROW} from unmatched_money u
    where u.organization_id = ${organizationId} and u.id = ${unmatchedId}`)
  const row = result.rows[0]
  if (!row) throw new Error('ledger: no such unmatched money')
  return moneyIn(tx, organizationId, row, books)
}

/** The debit side of a receipt's `recorded` entry. */
export async function matchedFrom(
  tx: DbOrTx,
  organizationId: string,
  receipt: { id: string; collectionAccountId: string; unmatchedMoneyId: string | null },
  books: Books,
): Promise<ReceiptDebit> {
  if (!receipt.unmatchedMoneyId) return { bank: receipt.collectionAccountId }
  const sits = await queueMoneyIn(tx, organizationId, receipt.unmatchedMoneyId, books)
  return sits === 'suspense' ? { role: 'suspense' } : { role: 'opening_balance_equity' }
}
