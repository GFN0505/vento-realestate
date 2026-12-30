import { unmatchedSourceLabel } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { type Books, firstOpenDay, movedWords } from '../books'
import { type DraftLine, line, present } from '../lines'
import { type Built, fresh, type LedgerKey, type LedgerSourceDef } from './types'

// Unmatched money in (Finance slice 12 plan §2 rule 9, decision 0089): money Paystack took that
// Vento can't place for certain. `received` debits the gateway's own 1180 child with it and credits
// suspense (2290), naming the gateway account, dated the first open day on or after the Lagos day
// it was paid (as goods received, 0063: the queue is written whatever the books say, so a
// payment dated in a locked month posts on the first day the books take). Paid on or before the
// books' start it is inside the gateway's opening balance already: `covered`, no entry (as
// openings/cover.ts treats a receipt then), so it is never counted twice. NGN only: money in
// another currency is queued with no posting (the gateway is naira and there is no rate), so it
// builds `empty`; slice 13 posts its naira at Paystack's settlement rate. Slice 13 adds resolve
// and dismiss.

type Row = {
  id: string
  received_on: string
  amount: string
  currency: string
  gateway_account_id: string
  reference: string
}

async function facts(tx: DbOrTx, organizationId: string, id: string): Promise<Row> {
  const result = await tx.execute<Row>(sql`
    select u.id, u.received_on::text as received_on, u.amount::text as amount, u.currency,
      t.gateway_account_id, t.reference
    from unmatched_money u
    join paystack_transactions t on t.organization_id = u.organization_id
      and t.id = u.paystack_transaction_id
    where u.organization_id = ${organizationId} and u.id = ${id}
  `)
  const r = result.rows[0]
  if (!r) throw new Error('ledger: no such unmatched money')
  return r
}

/** Pure: Dr the gateway [its account] / Cr suspense [its account], the same naira. */
export function receivedLines(r: Pick<Row, 'amount' | 'gateway_account_id'>): DraftLine[] {
  const dims = { collectionAccountId: r.gateway_account_id }
  return present([
    line({ bank: r.gateway_account_id }, 'debit', 'NGN', r.amount, null, dims),
    line({ role: 'suspense' }, 'credit', 'NGN', r.amount, null, dims),
  ])
}

async function build(
  tx: DbOrTx,
  organizationId: string,
  key: LedgerKey,
  books: Books,
): Promise<Built> {
  if (key.event !== 'received') {
    throw new Error(`ledger: unmatched money doesn't post ${key.event}`)
  }
  const r = await facts(tx, organizationId, key.id)
  if (r.currency !== 'NGN') return { kind: 'empty', event: 'received' }
  if (books.ledgerStartOn && r.received_on <= books.ledgerStartOn) {
    return { kind: 'covered', event: 'received' }
  }
  const entryDate = firstOpenDay(books, r.received_on)
  const moved = movedWords(books, r.received_on, entryDate)
  const head = unmatchedSourceLabel(r.reference)
  return {
    kind: 'entry',
    event: 'received',
    entryDate,
    description: moved ? `${head} · ${moved}` : head,
    ...fresh,
    lines: receivedLines(r),
  }
}

export const unmatchedMoneySource: LedgerSourceDef = { table: 'unmatched_money', build }
