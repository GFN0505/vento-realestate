import {
  type LedgerEvent,
  type LedgerSource,
  OPENING_SOURCES,
  REVERSAL_EVENTS,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { postingLinks } from '@/db/schema'
import { booksClosedError, closedFor, companyLockKey, readBooks } from './books'
import type { LedgerActor } from './chart-setup'
import type { DraftLine } from './lines'
import { readLink } from './links'
import { resolveAccounts } from './roles'
import { bankItemSource } from './sources/bank-item'
import { billPaymentSource } from './sources/bill-payment'
import { fxRevaluationSource } from './sources/fx-revaluation'
import { grnSource } from './sources/grn'
import { openingPositionSource } from './sources/opening-position'
import { paystackFeeSource } from './sources/paystack-fee'
import { paystackSettlementSource } from './sources/paystack-settlement'
import { receiptSource } from './sources/receipt'
import { refundDueSource } from './sources/refund-due'
import { refundPaymentSource } from './sources/refund-payment'
import type { LedgerKey, LedgerSourceDef } from './sources/types'
import { unmatchedMoneySource } from './sources/unmatched-money'
import { vendorBillSource } from './sources/vendor-bill'
import { whtRemittanceSource } from './sources/wht-remittance'
import { SYSTEM_ACTOR } from './system-actor'
import { writeEntries } from './write'

// Posting (Finance slice 2 plan §4–§5, decisions 0056, 0057 and 0065). Always inside the source's
// own transaction, after its rows are written, so a failed posting rolls the source back with it.
//   1. The source's company, with two advisory locks: the company's, shared (slice 3's catch-up
//      takes it exclusively, so it never runs beside a live posting), and the key's, exclusive,
//      so two connections posting one key queue and the second finds the first's link.
//   2. The books row FOR SHARE. Not started: return, having written nothing.
//   3. A link for the key: return `already` (a repeat burns no JE number).
//   3b. A reversal (receipt or goods received) whose original has no link yet: post the original
//      first (slice 3 plan §5). Once the books have started, every source dated on or before the
//      start has a `covered` link (cover.ts), so an original with none is one the catch-up hasn't
//      reached; mirroring it needs its entry. Covered originals keep posting `reversed_covered`.
//   4. Build the lines, map roles to accounts, refuse a closed date as the person would see it,
//      take the company's next number, and write the entry, its lines and the link.
// The database checks everything again at commit (0090).

export type PostCtx = LedgerActor
export type PostResult =
  | { outcome: 'posted'; entryId: string; number: number }
  | { outcome: 'covered' | 'empty' | 'already' | 'not_started' }

const SOURCES: Partial<Record<LedgerSource, LedgerSourceDef>> = {
  receipt: receiptSource,
  refund: refundDueSource,
  refund_payment: refundPaymentSource,
  grn: grnSource,
  opening_position: openingPositionSource,
  fx_revaluation: fxRevaluationSource,
  opening_revaluation: fxRevaluationSource,
  // Finance slice 8: posted on a bill's last approval; its void mirrors it.
  vendor_bill: vendorBillSource,
  // Finance slice 9: a payment on a bill, with its WHT.
  bill_payment: billPaymentSource,
  // Finance slice 10: what a company paid an authority for a month's WHT.
  wht_remittance: whtRemittanceSource,
  // Finance slice 12: Paystack money Vento can't place, into suspense (decision 0089).
  unmatched_money: unmatchedMoneySource,
  // Finance slice 13 (decision 0092): Paystack's fee once per transaction, and each payout.
  paystack_transaction: paystackFeeSource,
  paystack_settlement: paystackSettlementSource,
  // Finance slice 14 (decision 0095): Record bank item on a statement line.
  bank_item: bankItemSource,
}

/**
 * A reversal's key is one record either way: mirrored or posted fresh. So is an opening's undo
 * (slice 3): `undone` mirrors a posted opening, `undone_covered` one the opening balances counted;
 * a repeat under the other event is `already`, never the one-undo unique index.
 */
const REVERSAL: readonly LedgerEvent[] = REVERSAL_EVENTS
const SAME_KEY: Partial<Record<LedgerEvent, readonly LedgerEvent[]>> = {
  reversed: REVERSAL,
  reversed_covered: REVERSAL,
  // Finance slice 13: a Paystack receipt's reversal into suspense, or a matched one's out of the
  // gateway (receipt.ts).
  reversed_to_suspense: REVERSAL,
  reversed_to_gateway: REVERSAL,
  undone: ['undone', 'undone_covered'],
  undone_covered: ['undone', 'undone_covered'],
}

/** The event a reversal mirrors, per source that reverses. */
const ORIGINAL: Partial<Record<LedgerSource, LedgerEvent>> = {
  receipt: 'recorded',
  grn: 'received',
  vendor_bill: 'recorded',
  bill_payment: 'paid',
  wht_remittance: 'paid',
}

/**
 * The original key a reversal must post first, or null. A receipt imported as an opening has no
 * `recorded` key (its money is the opening position's), so only receipts of kind `receipt` count.
 */
async function unpostedOriginal(
  tx: DbOrTx,
  organizationId: string,
  key: LedgerKey,
): Promise<LedgerKey | null> {
  const event = ORIGINAL[key.source]
  if (!event || !REVERSAL.includes(key.event)) return null
  if (await readLink(tx, organizationId, key.source, key.id, [event])) return null
  if (key.source === 'receipt') {
    const result = await tx.execute<{ kind: string }>(sql`select kind::text as kind from receipts
      where organization_id = ${organizationId} and id = ${key.id}`)
    if (result.rows[0]?.kind !== 'receipt') return null
  }
  return { source: key.source, id: key.id, event }
}

async function lockCompany(
  tx: DbOrTx,
  organizationId: string,
  table: string,
  key: LedgerKey,
): Promise<string> {
  const keyText = `ledger-key:${organizationId}:${key.source}:${key.id}`
  const result = await tx.execute<{ entity_id: string }>(sql`
    select s.entity_id,
      pg_advisory_xact_lock_shared(${companyLockKey(sql`s.organization_id`, sql`s.entity_id`)}),
      pg_advisory_xact_lock(hashtextextended(${keyText}::text, 0))
    from ${sql.identifier(table)} s
    where s.organization_id = ${organizationId} and s.id = ${key.id}
  `)
  const row = result.rows[0]
  if (!row) throw new Error(`ledger: no ${key.source} ${key.id} in this organization`)
  return row.entity_id
}

/**
 * The accounts a key would post to, written nowhere: the catch-up names the account behind a
 * guard's refusal with it (catch-up/stop.ts). Empty when nothing would post.
 */
export async function accountsFor(tx: DbOrTx, ctx: PostCtx, key: LedgerKey): Promise<string[]> {
  const source = SOURCES[key.source]
  if (!source) return []
  const entityId = await lockCompany(tx, ctx.organizationId, source.table, key)
  const books = await readBooks(tx, ctx.organizationId, entityId)
  if (!books?.startedAt) return []
  const built = await source.build(tx, ctx.organizationId, key, books)
  return built.kind === 'entry' ? resolveAccounts(tx, ctx, built.lines) : []
}

/** Posts one key in the source's transaction. See the steps above. */
export async function post(tx: DbOrTx, ctx: PostCtx, key: LedgerKey): Promise<PostResult> {
  const source = SOURCES[key.source]
  if (!source) throw new Error(`ledger: ${key.source} doesn't post yet`)
  const { organizationId } = ctx
  const entityId = await lockCompany(tx, organizationId, source.table, key)
  const books = await readBooks(tx, organizationId, entityId)
  if (!books?.startedAt) return { outcome: 'not_started' }
  const events = SAME_KEY[key.event] ?? [key.event]
  if (await readLink(tx, organizationId, key.source, key.id, events)) return { outcome: 'already' }
  const original = await unpostedOriginal(tx, organizationId, key)
  // Posted as System: nobody asked for it, and the person reversing didn't record it. Dated its
  // own day: in a locked month it is refused in the lock's words, which is why slice 6's lock must
  // wait for the catch-up to finish (plan §12).
  if (original) await post(tx, { organizationId, ...SYSTEM_ACTOR }, original)
  const built = await source.build(tx, organizationId, key, books)
  if (built.kind !== 'entry') {
    await tx.insert(postingLinks).values({
      organizationId,
      entityId,
      sourceType: key.source,
      sourceId: key.id,
      event: built.event,
      outcome: built.kind,
    })
    return { outcome: built.kind }
  }
  const opening = (OPENING_SOURCES as readonly LedgerSource[]).includes(key.source)
  const closed = closedFor(books, built.entryDate, opening)
  if (closed) throw booksClosedError(books, closed, built.entryDate)
  const accounts = await resolveAccounts(tx, ctx, built.lines)
  const [written] = await writeEntries(tx, ctx, entityId, [{ key, built, accounts }])
  if (!written) throw new Error('ledger: the entry was not written')
  return { outcome: 'posted', ...written }
}

/**
 * Sources whose lines come from outside the source row (Finance slice 5, decision 0074): an
 * approval's execute brings them, with its own date, reason and request. The table each key's
 * company is read from.
 */
const PREPARED_TABLES: Partial<Record<LedgerSource, string>> = {
  manual_journal: 'journal_drafts',
}

/** An entry the caller has built: its key, header and lines (in posting order). */
export type Prepared = {
  key: LedgerKey
  entryDate: string
  description: string
  reason: string | null
  approvalRequestId: string | null
  reversesEntryId: string | null
  lines: readonly DraftLine[]
}

/**
 * Steps 1 to 4 of `post` with the caller's lines, in the caller's transaction (ledger-internal:
 * manual journals' execute). The key's lock and the company's (shared), the books FOR SHARE (not
 * started: nothing written), an existing link (`already`, no JE number burnt), the closed date in
 * the person's words, then the company's next number and the entry. The database checks it all
 * again at commit (0090), the mirror line for line on a reversal.
 */
export async function postPrepared(
  tx: DbOrTx,
  ctx: PostCtx,
  prepared: Prepared,
): Promise<PostResult> {
  const { key } = prepared
  const table = PREPARED_TABLES[key.source]
  if (!table) throw new Error(`ledger: ${key.source} doesn't post prepared lines`)
  const { organizationId } = ctx
  const entityId = await lockCompany(tx, organizationId, table, key)
  const books = await readBooks(tx, organizationId, entityId)
  if (!books?.startedAt) return { outcome: 'not_started' }
  const events = SAME_KEY[key.event] ?? [key.event]
  if (await readLink(tx, organizationId, key.source, key.id, events)) return { outcome: 'already' }
  const closed = closedFor(books, prepared.entryDate)
  if (closed) throw booksClosedError(books, closed, prepared.entryDate)
  const lines = [...prepared.lines]
  const accounts = await resolveAccounts(tx, ctx, lines)
  const built = {
    kind: 'entry' as const,
    event: key.event,
    entryDate: prepared.entryDate,
    description: prepared.description,
    reversesEntryId: prepared.reversesEntryId,
    reason: prepared.reason,
    approvalRequestId: prepared.approvalRequestId,
    lines,
  }
  const [written] = await writeEntries(tx, ctx, entityId, [{ key, built, accounts }])
  if (!written) throw new Error('ledger: the entry was not written')
  return { outcome: 'posted', ...written }
}
