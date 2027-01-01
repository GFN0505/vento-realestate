import {
  type BankItemKind,
  type BankLineMatch,
  type BankLineProposal,
  type Currency,
  collectionAccountLabel,
  dueDateText,
  journalRef,
  type LineCandidate,
  notBuyerMatchWords,
  proposalWords,
  type ReversalReason,
  receiptRef,
  reversedMatchWords,
  type StatementAccount,
  type StatementLineRow,
  subscriptionRef,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { lineMoved } from './dating'
import { lineDigest, PROPOSED_AT_TEXT } from './line'

// Statement lines as the page shows them (Finance slice 14 plan §7): one query for the page of
// lines (with the account, the match and who did what), one for their candidates. Narrations
// reach the page (the member's own company's bank data) but never a log or the audit.

type Raw = {
  id: string
  statement_id: string
  line_on: string
  narration: string
  reference: string | null
  direction: 'credit' | 'debit'
  amount: string
  currency: Currency
  balance: string | null
  proposal: BankLineProposal
  proposed_receipt_id: string | null
  proposed_settlement_id: string | null
  proposed_subscription_id: string | null
  candidate_ids: string[]
  proposal_note: string | null
  proposed_at: string
  match: BankLineMatch | null
  receipt_id: string | null
  receipt_number: number | null
  receipt_reversed_reason: ReversalReason | null
  receipt_subscribed_on: string | null
  settlement_id: string | null
  settlement_on: string | null
  matched_by: string | null
  matched_at: Date | string | null
  posted_on: string | null
  left_note: string | null
  left_by: string | null
  left_at: Date | string | null
  locked_through: string | null
  start_on: string | null
  account_id: string
  account_kind: 'bank' | 'gateway'
  bank_name: string
  account_name: string
  account_number: string | null
  entity_id: string
  company_name: string
  // Not buyer money (PR 2).
  bank_item_kind: BankItemKind | null
  entry_id: string | null
  entry_number: number | null
  clearing_draft_id: string | null
  clearing_status: string | null
  clearing_by: string | null
}

/** The select over `bank_statement_lines l`; the caller adds where, order and limit. */
export const LINE_SELECT = sql`
  select l.id, l.statement_id, l.line_on::text as line_on, l.narration, l.reference,
    l.direction::text as direction, l.amount::text as amount, l.currency,
    l.balance::text as balance, l.proposal::text as proposal, l.proposed_receipt_id,
    l.proposed_settlement_id, l.proposed_subscription_id,
    l.candidate_ids::text[] as candidate_ids, l.proposal_note, ${PROPOSED_AT_TEXT} as proposed_at,
    l.match::text as match, l.receipt_id, r.number as receipt_number,
    (select v.reason::text from receipt_reversals v where v.organization_id = r.organization_id
      and v.receipt_id = r.id limit 1) as receipt_reversed_reason,
    rs.subscribed_on::text as receipt_subscribed_on,
    l.paystack_settlement_id as settlement_id, ps.settled_on::text as settlement_on,
    mu.name as matched_by, l.matched_at, l.posted_on::text as posted_on, l.left_note,
    lu.name as left_by, l.left_at, b.locked_through::text as locked_through, b.ledger_start_on::text as start_on,
    a.id as account_id, a.kind::text as account_kind, a.bank_name, a.account_name,
    a.account_number, e.id as entity_id, e.name as company_name,
    l.bank_item_kind::text as bank_item_kind, ne.id as entry_id, ne.number as entry_number,
    ld.id as clearing_draft_id, ld.status as clearing_status, ld.by as clearing_by
  from bank_statement_lines l
  join collection_accounts a on a.organization_id = l.organization_id
    and a.id = l.collection_account_id
  join entities e on e.organization_id = l.organization_id and e.id = l.entity_id
  left join receipts r on r.organization_id = l.organization_id and r.id = l.receipt_id
  left join subscriptions rs on rs.organization_id = r.organization_id and rs.id = r.subscription_id
  left join paystack_settlements ps on ps.organization_id = l.organization_id
    and ps.id = l.paystack_settlement_id
  left join users mu on mu.id = l.matched_by_user_id
  left join users lu on lu.id = l.left_by_user_id
  left join books_settings b on b.organization_id = l.organization_id
    and b.entity_id = l.entity_id
  left join lateral (select je.id, je.number from journal_entries je
    where je.organization_id = l.organization_id
      and ((l.match::text = 'bank_item' and je.source_type::text = 'bank_item'
          and je.source_id = l.id and je.event::text = 'recorded')
        or (l.match::text = 'journal' and je.id = (select d.entry_id from journal_drafts d
          where d.organization_id = l.organization_id and d.id = l.journal_draft_id)))
    limit 1) ne on l.match::text in ('bank_item', 'journal')
  left join lateral (select d.id, d.status::text as status, du.name as by from journal_drafts d
    join users du on du.id = d.created_by_user_id
    where d.organization_id = l.organization_id and d.clears_statement_line_id = l.id
      and d.status in ('draft', 'sent')
    limit 1) ld on true`

type Candidates = {
  receipts: Map<string, Extract<LineCandidate, { kind: 'receipt' }>>
  settlements: Map<string, Extract<LineCandidate, { kind: 'settlement' }>>
  sales: Map<string, Extract<LineCandidate, { kind: 'sale' }>>
}

const uuids = (ids: readonly string[]) => `{${ids.join(',')}}`

async function candidatesOf(
  tx: DbOrTx,
  organizationId: string,
  rows: readonly Raw[],
): Promise<Candidates> {
  const ids = [...new Set(rows.flatMap((r) => r.candidate_ids))]
  const saleIds = [
    ...new Set(rows.map((r) => r.proposed_subscription_id).filter((x): x is string => !!x)),
  ]
  const out: Candidates = { receipts: new Map(), settlements: new Map(), sales: new Map() }
  if (ids.length) {
    const rs = await tx.execute<{
      id: string
      number: number | null
      received_on: string
      buyer_name: string
    }>(sql`
      select r.id, r.number, r.received_on::text as received_on, c.name as buyer_name
      from receipts r join contacts c on c.organization_id = r.organization_id
        and c.id = r.contact_id
      where r.organization_id = ${organizationId} and r.id = any(${uuids(ids)}::uuid[])`)
    for (const r of rs.rows) {
      out.receipts.set(r.id, {
        kind: 'receipt',
        id: r.id,
        number: receiptRef(r.number ?? 0),
        receivedOn: r.received_on,
        buyerName: r.buyer_name,
      })
    }
    const ps = await tx.execute<{ id: string; settled_on: string; paid: string }>(sql`
      select p.id, p.settled_on::text as settled_on, p.effective_amount::text as paid
      from paystack_settlements p
      where p.organization_id = ${organizationId} and p.id = any(${uuids(ids)}::uuid[])`)
    for (const p of ps.rows) {
      out.settlements.set(p.id, {
        kind: 'settlement',
        id: p.id,
        settledOn: p.settled_on,
        paid: p.paid,
        otherAccount: null,
      })
    }
  }
  if (saleIds.length) {
    const ss = await tx.execute<{ id: string; number: number; buyer_name: string; unit: string }>(
      sql`select s.id, s.number, c.name as buyer_name, u.number as unit from subscriptions s
        join contacts c on c.organization_id = s.organization_id and c.id = s.contact_id
        join units u on u.organization_id = s.organization_id and u.id = s.unit_id
        where s.organization_id = ${organizationId} and s.id = any(${uuids(saleIds)}::uuid[])`,
    )
    for (const s of ss.rows) {
      out.sales.set(s.id, {
        kind: 'sale',
        id: s.id,
        number: subscriptionRef(s.number),
        buyerName: s.buyer_name,
        unitNumber: s.unit,
        covers: null,
      })
    }
  }
  return out
}

const asIso = (v: Date | string) => new Date(v).toISOString()

export function accountOf(r: Raw): StatementAccount {
  return {
    id: r.account_id,
    label: collectionAccountLabel({
      kind: r.account_kind,
      bankName: r.bank_name,
      accountName: r.account_name,
      accountNumber: r.account_number,
    }),
    currency: r.currency,
    company: { id: r.entity_id, name: r.company_name },
  }
}

function matchWordsOf(r: Raw): string | null {
  if (!r.match) return null
  const receipt = r.receipt_number !== null ? receiptRef(r.receipt_number) : null
  if (receipt && r.receipt_reversed_reason) {
    return reversedMatchWords(receipt, r.receipt_reversed_reason)
  }
  const by = r.matched_by ?? 'someone'
  if (r.match === 'receipt_recorded') return `Recorded as ${receipt} by ${by}`
  if (r.match === 'receipt_linked') return `Linked to ${receipt} by ${by}`
  if (r.match === 'bank_item' || r.match === 'journal') {
    const journal = r.entry_number === null ? null : journalRef(r.entry_number)
    return notBuyerMatchWords(r.match, { kind: r.bank_item_kind, journal, by })
  }
  if (r.match === 'settlement_linked') {
    return `Linked to the Paystack settlement of ${dueDateText(r.settlement_on ?? r.line_on)} by ${by}`
  }
  return null
}

function rowOf(r: Raw, c: Candidates): StatementLineRow {
  const sale = r.proposed_subscription_id ? c.sales.get(r.proposed_subscription_id) : undefined
  const listed: LineCandidate[] = r.candidate_ids.flatMap((id) => {
    const found = c.receipts.get(id) ?? c.settlements.get(id)
    return found ? [found] : []
  })
  if (sale) listed.push({ ...sale, covers: r.proposal === 'exact' ? r.proposal_note : null })
  const receipt = r.proposed_receipt_id ? c.receipts.get(r.proposed_receipt_id) : undefined
  const settlement = r.proposed_settlement_id
    ? c.settlements.get(r.proposed_settlement_id)
    : undefined
  const account = accountOf(r)
  return {
    id: r.id,
    statementId: r.statement_id,
    lineOn: r.line_on,
    narration: r.narration,
    reference: r.reference,
    direction: r.direction,
    amount: r.amount,
    currency: r.currency,
    balance: r.balance,
    proposal: r.proposal,
    proposalWords: proposalWords(r.proposal, {
      receipt: receipt?.number,
      settledOn: settlement?.settledOn,
      sale: sale?.number,
      covers: r.proposal === 'exact' ? r.proposal_note : null,
      note: r.proposal_note ?? undefined,
      direction: r.direction,
    }),
    candidates: listed.slice(0, 5),
    digest: lineDigest({ proposal: r.proposal, proposedAt: r.proposed_at }),
    match: r.match,
    matchWords: matchWordsOf(r),
    matched:
      r.match && r.matched_at
        ? {
            by: r.matched_by ?? '',
            at: asIso(r.matched_at),
            receipt:
              r.receipt_id && r.receipt_number !== null
                ? { id: r.receipt_id, number: receiptRef(r.receipt_number) }
                : null,
            settlement:
              r.settlement_id && r.settlement_on
                ? { id: r.settlement_id, settledOn: r.settlement_on }
                : null,
            entry:
              r.entry_id && r.entry_number !== null
                ? { id: r.entry_id, number: journalRef(r.entry_number) }
                : null,
          }
        : null,
    clearing:
      r.clearing_draft_id && r.clearing_by
        ? { draftId: r.clearing_draft_id, waiting: r.clearing_status === 'sent', by: r.clearing_by }
        : null,
    left:
      r.left_note && r.left_at
        ? { by: r.left_by ?? '', at: asIso(r.left_at), note: r.left_note }
        : null,
    postedOn: r.posted_on,
    movedWords: r.posted_on
      ? lineMoved(
          { lockedThrough: r.locked_through, ledgerStartOn: r.start_on },
          account.label,
          r.line_on,
          r.posted_on,
          r.receipt_subscribed_on ?? undefined,
        )
      : null,
  }
}

/** The rows of a page: `where` (and order, limit) over `l`, already scoped by the caller. */
export async function lineRows(
  tx: DbOrTx,
  organizationId: string,
  tail: SQL,
): Promise<(StatementLineRow & { account: StatementAccount })[]> {
  const r = await tx.execute<Raw>(sql`${LINE_SELECT} ${tail}`)
  const c = await candidatesOf(tx, organizationId, r.rows)
  return r.rows.map((x) => ({ ...rowOf(x, c), account: accountOf(x) }))
}

/** One line as the page shows it (after a write, in the same transaction). */
export async function lineRow(
  tx: DbOrTx,
  organizationId: string,
  lineId: string,
): Promise<StatementLineRow> {
  const [row] = await lineRows(
    tx,
    organizationId,
    sql`where l.organization_id = ${organizationId} and l.id = ${lineId}`,
  )
  if (!row) throw new Error('statement line vanished')
  const { account: _account, ...line } = row
  return line
}
