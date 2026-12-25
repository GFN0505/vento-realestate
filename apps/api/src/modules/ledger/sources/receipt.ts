import { lagosTodayIso, receiptRef, subscriptionRef } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { type DraftLine, type LineDims, line, mirror, present, withRounding } from '../lines'
import { entryLines, readLink } from '../links'
import { type ReceiptSplit, receiptSplit } from '../split'
import { type Built, fresh, type LedgerKey, type LedgerSourceDef } from './types'

// Receipts (Finance slice 2 plan §2, posting table): `recorded` debits the bank account's own
// ledger account with what came in and credits buyer money held (2200) and buyer charges held
// (2210) by the split, at the receipt's own rate. `reversed` mirrors the recorded entry, dated the
// Lagos day the reversal was approved. A receipt whose posting key was covered by the opening
// balances has no entry to mirror: its reversal posts fresh from the receipt row as
// `reversed_covered`. One the catch-up hasn't reached yet has its `recorded` posted first
// (post.ts, slice 3), so it mirrors. One with nothing posted (`empty`)
// writes `empty` for its reversal too.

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
}

async function facts(tx: DbOrTx, organizationId: string, id: string): Promise<ReceiptFacts> {
  const result = await tx.execute<Row>(sql`
    select r.id, r.kind::text as kind, r.number, r.subscription_id, s.number as subscription_no,
      r.contact_id, s.project_id, r.received_on::text as received_on, r.currency,
      r.collection_account_id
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
  }
}

const saleDims = (r: ReceiptFacts): LineDims => ({
  projectId: r.projectId,
  subscriptionId: r.subscriptionId,
  contactId: r.contactId,
})

/**
 * Pure: Dr bank [bank account, project] what came in; Cr 2200 held and 2210 charges [sale,
 * buyer, project], each at the receipt's rate; a kobo of rounding between them to 7900.
 */
export function recordedLines(r: ReceiptFacts, split: ReceiptSplit): DraftLine[] {
  if (!r.collectionAccountId) throw new Error('ledger: an opening position is not a receipt')
  const sale = saleDims(r)
  const bank = line({ bank: r.collectionAccountId }, 'debit', r.currency, split.amount, split.fx, {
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
export function coveredReversalLines(r: ReceiptFacts, split: ReceiptSplit): DraftLine[] {
  return recordedLines(r, split).map((l) => ({
    ...l,
    side: l.side === 'debit' ? 'credit' : 'debit',
  }))
}

/** The Lagos day of an instant: a reversal at 23:30 UTC on 31 Dec is dated 1 Jan. */
export const lagosDayOf = (at: Date) => lagosTodayIso(at)

type Reversal = {
  note: string
  approval_request_id: string
  created_at: string | Date
}

async function reversalOf(tx: DbOrTx, organizationId: string, receiptId: string) {
  const result = await tx.execute<Reversal>(sql`
    select note, approval_request_id, created_at from receipt_reversals
    where organization_id = ${organizationId} and receipt_id = ${receiptId}
  `)
  const rev = result.rows[0]
  if (!rev) throw new Error('ledger: the receipt has no reversal')
  return rev
}

const label = (r: ReceiptFacts) =>
  `${receiptRef(r.number ?? 0)} · ${subscriptionRef(r.subscriptionNo)}`

async function build(tx: DbOrTx, organizationId: string, key: LedgerKey): Promise<Built> {
  const r = await facts(tx, organizationId, key.id)
  if (key.event === 'recorded') {
    const split = await receiptSplit(tx, organizationId, r.id)
    return {
      kind: 'entry',
      event: 'recorded',
      entryDate: r.receivedOn,
      description: `Receipt ${label(r)}`,
      ...fresh,
      lines: recordedLines(r, split),
    }
  }
  if (key.event !== 'reversed' && key.event !== 'reversed_covered') {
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
  if (original?.outcome === 'posted' && original.entryId) {
    const lines = mirror(await entryLines(tx, organizationId, original.entryId))
    return { ...common, event: 'reversed', reversesEntryId: original.entryId, lines }
  }
  const split = await receiptSplit(tx, organizationId, r.id)
  const lines = coveredReversalLines(r, split)
  return { ...common, event: 'reversed_covered', reversesEntryId: null, lines }
}

export const receiptSource: LedgerSourceDef = { table: 'receipts', build }
