import {
  lagosTodayIso,
  REVERSAL_EVENTS,
  type ReversalReason,
  receiptRef,
  requeuesOnReversal,
  subscriptionRef,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import type { Books } from '../books'
import {
  type DraftLine,
  type LineDims,
  type LineTarget,
  line,
  mirror,
  present,
  withRounding,
} from '../lines'
import { entryLines, readLink } from '../links'
import { type ReceiptSplit, receiptSplit } from '../split'
import { matchedFrom, type ReceiptDebit } from './receipt-debit'
import { type Built, fresh, type LedgerKey, type LedgerSourceDef } from './types'

// Receipts (Finance slice 2 plan §2, posting table): `recorded` debits the bank account's own
// ledger account with what came in and credits buyer money held (2200) and buyer charges held
// (2210) by the split, at the receipt's own rate. `reversed` mirrors the recorded entry, dated the
// Lagos day the reversal was approved. A receipt whose posting key was covered by the opening
// balances has no entry to mirror: its reversal posts fresh from the receipt row as
// `reversed_covered`. One the catch-up hasn't reached yet has its `recorded` posted first
// (post.ts, slice 3), so it mirrors. One with nothing posted (`empty`)
// writes `empty` for its reversal too.
//
// Finance slice 13 (decision 0093; owner, 31 Dec 2026):
//  - A receipt matched from Unmatched money in debits suspense, or opening balance equity when
//    its money is inside the opening balances (receipt-debit.ts), never the gateway: Paystack's
//    clearing took the money when it was queued.
//  - A receipt that came through Paystack, reversed for the wrong sale, the wrong amount or
//    another reason (shared `requeuesOnReversal`), goes back in the queue (finance/paystack
//    requeue.ts), because Paystack still holds the money: a matched one mirrors its entry (back
//    into suspense or opening balance equity); one Paystack made posts `reversed_to_suspense`,
//    its lines with the gateway's credit moved to suspense.
//  - Reversed because the bank recalled it, it was recorded twice, or for AML review, nothing
//    goes back in the queue and the money leaves the gateway as any receipt's does: one Paystack
//    made mirrors as before; a matched one posts `reversed_to_gateway`, its mirror with the
//    suspense (or equity) credit moved to the gateway.
//  The two `reversed_to_…` entries are posted fresh, not mirrors (`reverses_entry_id` null).

export type ReceiptFacts = {
  id: string
  kind: 'receipt' | 'opening'
  number: number | null
  subscriptionId: string
  subscriptionNo: number
  contactId: string
  projectId: string
  receivedOn: string
  currency: string
  collectionAccountId: string | null
  paystackTransactionId: string | null
  unmatchedMoneyId: string | null
}

type Row = {
  id: string
  kind: 'receipt' | 'opening'
  number: number | null
  subscription_id: string
  subscription_no: number
  contact_id: string
  project_id: string
  received_on: string
  currency: string
  collection_account_id: string | null
  paystack_transaction_id: string | null
  unmatched_money_id: string | null
}

async function facts(tx: DbOrTx, organizationId: string, id: string): Promise<ReceiptFacts> {
  const result = await tx.execute<Row>(sql`
    select r.id, r.kind::text as kind, r.number, r.subscription_id, s.number as subscription_no,
      r.contact_id, s.project_id, r.received_on::text as received_on, r.currency,
      r.collection_account_id, r.paystack_transaction_id, r.unmatched_money_id
    from receipts r
    join subscriptions s on s.organization_id = r.organization_id and s.id = r.subscription_id
    where r.organization_id = ${organizationId} and r.id = ${id}
  `)
  const r = result.rows[0]
  if (!r) throw new Error('ledger: no such receipt')
  return {
    id: r.id,
    kind: r.kind,
    number: r.number,
    subscriptionId: r.subscription_id,
    subscriptionNo: r.subscription_no,
    contactId: r.contact_id,
    projectId: r.project_id,
    receivedOn: r.received_on,
    currency: r.currency,
    collectionAccountId: r.collection_account_id,
    paystackTransactionId: r.paystack_transaction_id,
    unmatchedMoneyId: r.unmatched_money_id,
  }
}

const saleDims = (r: ReceiptFacts): LineDims => ({
  projectId: r.projectId,
  subscriptionId: r.subscriptionId,
  contactId: r.contactId,
})

/**
 * Pure: Dr bank [bank account, project] what came in (or, matched from the queue, suspense or
 * opening balance equity, naming the gateway); Cr 2200 held and 2210 charges [sale, buyer,
 * project], each at the receipt's rate; a kobo of rounding between them to 7900.
 */
export function recordedLines(
  r: ReceiptFacts,
  split: ReceiptSplit,
  debit: ReceiptDebit | null = null,
): DraftLine[] {
  if (!r.collectionAccountId) throw new Error('ledger: an opening position is not a receipt')
  const sale = saleDims(r)
  const from = debit ?? { bank: r.collectionAccountId }
  const bank = line(from, 'debit', r.currency, split.amount, split.fx, {
    projectId: r.projectId,
    collectionAccountId: r.collectionAccountId,
  })
  const held = line(
    { role: 'contract_liability' },
    'credit',
    r.currency,
    split.held,
    split.fx,
    sale,
  )
  const charges = line(
    { role: 'buyer_charges_held' },
    'credit',
    r.currency,
    split.charges,
    split.fx,
    sale,
  )
  return withRounding(present([bank, held, charges]), { projectId: r.projectId })
}

/** Pure: the recorded lines the other way round, for a receipt with no entry to mirror. */
export function coveredReversalLines(
  r: ReceiptFacts,
  split: ReceiptSplit,
  debit: ReceiptDebit | null = null,
): DraftLine[] {
  return recordedLines(r, split, debit).map((l) => ({
    ...l,
    side: l.side === 'debit' ? 'credit' : 'debit',
  }))
}

/**
 * Pure: the given reversal lines (the original's mirrored, or the recorded lines turned round)
 * with the one credit naming the gateway (its bank line, or a matched receipt's suspense or
 * equity line, which names it too) moved to `to`. Every other line is unchanged.
 */
export function movedCredit(
  r: ReceiptFacts,
  lines: readonly DraftLine[],
  to: LineTarget,
): DraftLine[] {
  let moved = 0
  const out = lines.map((l) => {
    if (l.side !== 'credit' || l.dims.collectionAccountId !== r.collectionAccountId) return l
    moved += 1
    return { ...l, target: to }
  })
  if (moved !== 1) throw new Error('ledger: a Paystack receipt reversal has no gateway line')
  return out
}

/** A Paystack receipt's reversal into suspense (owner, 31 Dec 2026). */
export const toSuspenseLines = (r: ReceiptFacts, lines: readonly DraftLine[]) =>
  movedCredit(r, lines, { role: 'suspense' })

/**
 * How a receipt's reversal posts, beyond mirroring: a Paystack receipt reversed to go back in
 * the queue moves its gateway credit to suspense (`to_suspense`); a matched one reversed for
 * good moves its suspense credit to the gateway (`to_gateway`); otherwise none.
 */
export function reversalMove(
  r: ReceiptFacts,
  reason: ReversalReason,
): 'to_suspense' | 'to_gateway' | null {
  if (r.paystackTransactionId === null) return null
  const requeue = requeuesOnReversal(reason)
  if (r.unmatchedMoneyId) return requeue ? null : 'to_gateway'
  return requeue ? 'to_suspense' : null
}

/** The matched receipt's debit (suspense or opening equity), else null (its own account). */
async function debitOf(tx: DbOrTx, organizationId: string, r: ReceiptFacts, books: Books) {
  if (!r.unmatchedMoneyId || !r.collectionAccountId) return null
  const receipt = {
    id: r.id,
    collectionAccountId: r.collectionAccountId,
    unmatchedMoneyId: r.unmatchedMoneyId,
  }
  return matchedFrom(tx, organizationId, receipt, books)
}

/** The Lagos day of an instant: a reversal at 23:30 UTC on 31 Dec is dated 1 Jan. */
export const lagosDayOf = (at: Date) => lagosTodayIso(at)

type Reversal = {
  note: string
  reason: ReversalReason
  approval_request_id: string
  created_at: string | Date
}

async function reversalOf(tx: DbOrTx, organizationId: string, receiptId: string) {
  const result = await tx.execute<Reversal>(sql`
    select note, reason::text as reason, approval_request_id, created_at from receipt_reversals
    where organization_id = ${organizationId} and receipt_id = ${receiptId}
  `)
  const rev = result.rows[0]
  if (!rev) throw new Error('ledger: the receipt has no reversal')
  return rev
}

const label = (r: ReceiptFacts) =>
  `${receiptRef(r.number ?? 0)} · ${subscriptionRef(r.subscriptionNo)}`

async function build(
  tx: DbOrTx,
  organizationId: string,
  key: LedgerKey,
  books: Books,
): Promise<Built> {
  const r = await facts(tx, organizationId, key.id)
  if (key.event === 'recorded') {
    const split = await receiptSplit(tx, organizationId, r.id)
    return {
      kind: 'entry',
      event: 'recorded',
      entryDate: r.receivedOn,
      description: `Receipt ${label(r)}`,
      ...fresh,
      lines: recordedLines(r, split, await debitOf(tx, organizationId, r, books)),
    }
  }
  if (!(REVERSAL_EVENTS as readonly string[]).includes(key.event)) {
    throw new Error(`ledger: a receipt doesn't post ${key.event}`)
  }
  const rev = await reversalOf(tx, organizationId, r.id)
  const original = await readLink(tx, organizationId, 'receipt', r.id, ['recorded'])
  if (original?.outcome === 'empty') return { kind: 'empty', event: 'reversed' }
  const common = {
    kind: 'entry' as const,
    entryDate: lagosDayOf(new Date(rev.created_at)),
    description: `Reversal of receipt ${label(r)}`,
    reason: rev.note,
    approvalRequestId: rev.approval_request_id,
  }
  const move = reversalMove(r, rev.reason)
  const freshEntry = (
    event: 'reversed_to_suspense' | 'reversed_to_gateway',
    lines: DraftLine[],
  ) => ({
    ...common,
    event,
    reversesEntryId: null,
    lines,
  })
  if (original?.outcome === 'posted' && original.entryId) {
    const lines = mirror(await entryLines(tx, organizationId, original.entryId))
    if (move === 'to_suspense') return freshEntry('reversed_to_suspense', toSuspenseLines(r, lines))
    if (move === 'to_gateway') {
      return freshEntry('reversed_to_gateway', movedCredit(r, lines, gatewayOf(r)))
    }
    return { ...common, event: 'reversed', reversesEntryId: original.entryId, lines }
  }
  const split = await receiptSplit(tx, organizationId, r.id)
  if (move === 'to_suspense') {
    return freshEntry('reversed_to_suspense', toSuspenseLines(r, coveredReversalLines(r, split)))
  }
  // A matched receipt inside the opening balances reversed for good: its cash is the gateway's.
  if (move === 'to_gateway')
    return freshEntry('reversed_to_gateway', coveredReversalLines(r, split))
  const lines = coveredReversalLines(r, split, await debitOf(tx, organizationId, r, books))
  return { ...common, event: 'reversed_covered', reversesEntryId: null, lines }
}

/** The receipt's own gateway (or bank) account. */
function gatewayOf(r: ReceiptFacts): LineTarget {
  if (!r.collectionAccountId) throw new Error('ledger: an opening position is not a receipt')
  return { bank: r.collectionAccountId }
}

export const receiptSource: LedgerSourceDef = { table: 'receipts', build }
