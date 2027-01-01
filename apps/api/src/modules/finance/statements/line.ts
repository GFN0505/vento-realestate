import {
  type BankItemKind,
  type BankLineMatch,
  type BankLineProposal,
  type Currency,
  dueDateText,
  journalRef,
  lineNotOpenMessage,
  receiptRef,
  STATEMENT_MESSAGES,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { conflict, notFound } from '@/lib/errors'
import { companySql } from './access'

// One statement line for a write (Finance slice 14 plan §2 rules 6–9): read in scope unlocked
// first (NOT_FOUND outside it), then locked FOR UPDATE at its place in the lock order. Its digest
// is what the page read: the proposal and when it was last set, so a line whose proposal changed
// meanwhile is skipped by Confirm ("Changed since you looked; check it again").

export type LineRow = {
  id: string
  entityId: string
  statementId: string
  collectionAccountId: string
  currency: Currency
  lineOn: string
  narration: string
  reference: string | null
  direction: 'credit' | 'debit'
  amount: string
  proposal: BankLineProposal
  proposedReceiptId: string | null
  proposedSettlementId: string | null
  proposedSubscriptionId: string | null
  candidateIds: string[]
  proposalNote: string | null
  proposedAt: string
  match: BankLineMatch | null
  receiptId: string | null
  receiptStatus: string | null
  receiptNumber: number | null
  settlementId: string | null
  matchedByUserId: string | null
  matchedByName: string | null
  matchedAt: Date | null
  matchedDigest: string | null
  reopenedAt: Date | null
  startOn: string | null
  bankItemKind: BankItemKind | null
  journalDraftId: string | null
  /** The bank item's or clearing journal's JE number, once matched so. */
  entryNumber: number | null
}

type Raw = {
  id: string
  entity_id: string
  statement_id: string
  collection_account_id: string
  currency: Currency
  line_on: string
  narration: string
  reference: string | null
  direction: 'credit' | 'debit'
  amount: string
  proposal: BankLineProposal
  proposed_receipt_id: string | null
  proposed_settlement_id: string | null
  proposed_subscription_id: string | null
  candidate_ids: string[]
  proposal_note: string | null
  proposed_at: string
  match: BankLineMatch | null
  receipt_id: string | null
  receipt_status: string | null
  receipt_number: number | null
  paystack_settlement_id: string | null
  matched_by_user_id: string | null
  matched_by_name: string | null
  matched_at: Date | string | null
  matched_digest: string | null
  reopened_at: Date | string | null
  start_on: string | null
  bank_item_kind: BankItemKind | null
  journal_draft_id: string | null
  entry_number: number | null
}

const asDate = (v: Date | string | null) => (v === null ? null : new Date(v))

function rowOf(r: Raw): LineRow {
  return {
    id: r.id,
    entityId: r.entity_id,
    statementId: r.statement_id,
    collectionAccountId: r.collection_account_id,
    currency: r.currency,
    lineOn: r.line_on,
    narration: r.narration,
    reference: r.reference,
    direction: r.direction,
    amount: r.amount,
    proposal: r.proposal,
    proposedReceiptId: r.proposed_receipt_id,
    proposedSettlementId: r.proposed_settlement_id,
    proposedSubscriptionId: r.proposed_subscription_id,
    candidateIds: r.candidate_ids,
    proposalNote: r.proposal_note,
    proposedAt: r.proposed_at,
    match: r.match,
    receiptId: r.receipt_id,
    receiptStatus: r.receipt_status,
    receiptNumber: r.receipt_number,
    settlementId: r.paystack_settlement_id,
    matchedByUserId: r.matched_by_user_id,
    matchedByName: r.matched_by_name,
    matchedAt: asDate(r.matched_at),
    matchedDigest: r.matched_digest,
    reopenedAt: asDate(r.reopened_at),
    startOn: r.start_on,
    bankItemKind: r.bank_item_kind,
    journalDraftId: r.journal_draft_id,
    entryNumber: r.entry_number,
  }
}

/** The page's digest of a line's proposal: it changes whenever the proposal is set again. */
export const lineDigest = (l: { proposal: string; proposedAt: string }) =>
  `${l.proposal}@${l.proposedAt}`

/** `proposed_at` as text with microseconds, the digest's half. */
export const PROPOSED_AT_TEXT = sql.raw(
  `to_char(l.proposed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US')`,
)

/**
 * The JE number that explains a line matched as Not buyer money (PR 2): its bank item's entry, or
 * the posted entry of the journal that cleared it. Over `bank_statement_lines l`.
 */
export const ENTRY_NUMBER = sql.raw(`(select je.number from journal_entries je
  where je.organization_id = l.organization_id
    and ((l.match::text = 'bank_item' and je.source_type::text = 'bank_item'
        and je.source_id = l.id and je.event::text = 'recorded')
      or (l.match::text = 'journal' and je.id = (select d.entry_id from journal_drafts d
        where d.organization_id = l.organization_id and d.id = l.journal_draft_id)))
  limit 1)`)

async function read(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  id: string,
  lock: boolean,
): Promise<LineRow | null> {
  const scope = companySql(ctx, 'l')
  if (scope === null) return null
  const r = await tx.execute<Raw>(sql`
    select l.id, l.entity_id, l.statement_id, l.collection_account_id, l.currency,
      l.line_on::text as line_on, l.narration, l.reference, l.direction::text as direction,
      l.amount::text as amount, l.proposal::text as proposal, l.proposed_receipt_id,
      l.proposed_settlement_id, l.proposed_subscription_id,
      l.candidate_ids::text[] as candidate_ids, l.proposal_note,
      ${PROPOSED_AT_TEXT} as proposed_at, l.match::text as match, l.receipt_id,
      r.status::text as receipt_status, r.number as receipt_number, l.paystack_settlement_id,
      l.matched_by_user_id, u.name as matched_by_name, l.matched_at, l.matched_digest,
      l.reopened_at, b.ledger_start_on::text as start_on,
      l.bank_item_kind::text as bank_item_kind, l.journal_draft_id, ${ENTRY_NUMBER} as entry_number
    from bank_statement_lines l
    left join receipts r on r.organization_id = l.organization_id and r.id = l.receipt_id
    left join users u on u.id = l.matched_by_user_id
    left join books_settings b on b.organization_id = l.organization_id
      and b.entity_id = l.entity_id
    where l.organization_id = ${ctx.organizationId} and l.id = ${id} ${scope}
    ${lock ? sql`for update of l` : sql``}`)
  const row = r.rows[0]
  return row ? rowOf(row) : null
}

/** The line in the member's companies, unlocked (NOT_FOUND otherwise). */
export async function lineInScope(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  id: string,
): Promise<LineRow> {
  const line = await read(tx, ctx, id, false)
  if (!line) throw notFound()
  return line
}

/** The line FOR UPDATE, read again (the caller has checked scope). */
export async function lockLine(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  id: string,
): Promise<LineRow> {
  const line = await read(tx, ctx, id, true)
  if (!line) throw notFound()
  return line
}

/** What the line is matched to, in words for "… matched this to RCT-0031 at 14:02". */
function matchedTo(line: LineRow): string {
  if (line.receiptNumber !== null) return receiptRef(line.receiptNumber)
  if (line.settlementId) return 'a Paystack settlement'
  if (line.entryNumber !== null) return journalRef(line.entryNumber)
  return 'a record'
}

const timeText = (at: Date | null) =>
  at
    ? at.toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Africa/Lagos',
      })
    : ''

/** Still unmatched (else "Aisha Bello matched this to RCT-0031 at 14:02."). */
export function assertLineOpen(line: LineRow): void {
  if (line.match === null) return
  throw conflict(
    'line_not_open',
    lineNotOpenMessage(line.matchedByName ?? 'Someone', matchedTo(line), timeText(line.matchedAt)),
  )
}

/** Money in, after the books' start: the only lines that become receipts. */
export function assertReceiptable(line: LineRow): void {
  if (line.direction !== 'credit') {
    throw conflict('line_direction', STATEMENT_MESSAGES.line_direction)
  }
  if (line.startOn !== null && line.lineOn <= line.startOn) {
    throw conflict('line_before_start', STATEMENT_MESSAGES.line_before_start)
  }
}

/** "28 Dec 2026", for the receipt's "From Wema ··6789 statement · 28 Dec 2026". */
export const lineDayText = (line: Pick<LineRow, 'lineOn'>) => dueDateText(line.lineOn)
