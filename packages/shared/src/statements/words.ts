import { auditDateText } from '../audit/labels'
import type { Currency } from '../common/schemas'
import { REVERSAL_REASON_LABELS, type ReversalReason } from '../payments/receipts-catalog'
import { dueDateText, moneyText } from '../payments/words'
import type { BankItemKind, BankLineMatch, BankLineProposal, StatementTab } from './schema'

// Finance slice 14 (plan §4 "Errors", §7): the words the matching page, Unmatched money in's Bank
// statements tab, the balance check and the API's refusals share. "Company", never "entity"
// (decision 0018). A narration is the bank's text: these words never repeat it.

export const STATEMENT_TAB_LABELS: Readonly<Record<StatementTab, string>> = {
  exact: 'Exact',
  check: 'Check',
  unmatched: 'Unmatched',
  debits: 'Debits',
  done: 'Done',
}

export const BANK_LINE_PROPOSAL_LABELS: Readonly<Record<BankLineProposal, string>> = {
  already_recorded: 'Already recorded',
  settlement: 'Paystack settlement',
  exact: 'Exact',
  check: 'Check',
  none: 'Unmatched',
  before_start: 'In the opening balances',
}

export const BANK_LINE_MATCH_LABELS: Readonly<Record<BankLineMatch, string>> = {
  receipt_linked: 'Linked to a receipt',
  settlement_linked: 'Linked to a Paystack settlement',
  receipt_recorded: 'Receipt issued',
  bank_item: 'Bank item recorded',
  journal: 'Cleared with a journal',
}

export const BANK_ITEM_LABELS: Readonly<Record<BankItemKind, string>> = {
  bank_charges: 'Bank charges',
  interest_received: 'Interest received',
  wht_deducted: 'WHT deducted by the bank',
}

/** What a Check line's words are worked out from. */
export type CheckWhy =
  | { why: 'two_receipts'; receipts: readonly string[] }
  | { why: 'two_settlements' }
  | { why: 'held'; receipt: string }
  | { why: 'settlement_elsewhere'; paystackId: string; account: string }
  | { why: 'amount_differs'; sale: string }
  | { why: 'wrong_letter'; sale: string }
  | { why: 'foreign'; sale: string; currency: string }
  | { why: 'cash'; sale: string }
  | { why: 'sale_closed'; sale: string }
  | { why: 'shared' }
  | { why: 'reopened'; receipt: string; reason: ReversalReason }
  | { why: 'journal_reversed'; journal: string }

/** A Check line's reason (plan §2 rule 5), stored as its `proposal_note` (≤ 200 characters). */
export function checkWords(c: CheckWhy): string {
  switch (c.why) {
    case 'two_receipts':
      return `${c.receipts.slice(0, -1).join(', ')} or ${c.receipts.at(-1)} could be this line.`
    case 'two_settlements':
      return 'Two Paystack settlements could be this line.'
    case 'held':
      return `${c.receipt} is held for AML review · link it`
    case 'settlement_elsewhere':
      return `Paystack settlement ${c.paystackId} was posted to ${c.account}. Check Settles to in Paystack.`
    case 'amount_differs':
      return `${c.sale}: the amount isn't what's due. Check the allocation.`
    case 'wrong_letter':
      return `The check letter doesn't match ${c.sale}. Check it's the right buyer.`
    case 'foreign':
      return `${c.sale} is in ${c.currency}: confirm the rate.`
    case 'cash':
      return `${c.sale}: this looks like cash paid in at a branch, so it's recorded as cash.`
    case 'sale_closed':
      return `${c.sale} isn't taking money.`
    case 'shared':
      return 'The same record fits another line on this statement. Pick the right one.'
    case 'reopened':
      return `${c.receipt} was reversed · ${REVERSAL_REASON_LABELS[c.reason]}. Match it again.`
    case 'journal_reversed':
      return `${c.journal}, which cleared this line, was reversed. Match it again.`
  }
}

/** "Exact · SUB-0142 · instalment 4", "Already recorded · RCT-0031". */
export function proposalWords(
  proposal: BankLineProposal,
  o: {
    receipt?: string
    settledOn?: string
    sale?: string
    covers?: string | null
    note?: string
    /** Money out is never a buyer's: its words say what it can be. */
    direction?: 'credit' | 'debit'
  },
): string {
  switch (proposal) {
    case 'already_recorded':
      return `Already recorded · ${o.receipt ?? 'a receipt'}`
    case 'settlement':
      return o.settledOn
        ? `Paystack settlement · ${dueDateText(o.settledOn)}`
        : 'Paystack settlement'
    case 'exact':
      return [`Exact · ${o.sale ?? 'a sale'}`, o.covers].filter(Boolean).join(' · ')
    case 'check':
      return o.note ?? 'Check this line.'
    case 'none':
      return o.direction === 'debit'
        ? 'Money out. Record it as a bank item.'
        : 'No match found. Find the buyer, or mark it as not buyer money.'
    case 'before_start':
      return 'In the opening balances: on or before the day the books start.'
  }
}

/** "RCT-0031 was reversed · Recalled by the bank": a line left matched by a reversal. */
export function reversedMatchWords(receipt: string, reason: ReversalReason): string {
  return `${receipt} was reversed · ${REVERSAL_REASON_LABELS[reason]}`
}

/** "Paid into Wema Bank ··6789 on 28 Oct 2026 · dated 1 Nov 2026 because October 2026 is locked". */
export function lineMovedWords(
  account: string,
  lineOn: string,
  postedOn: string,
  because: string | null,
): string | null {
  if (lineOn === postedOn) return null
  const head = `Paid into ${account} on ${dueDateText(lineOn)} · dated ${dueDateText(postedOn)}`
  return because ? `${head} because ${because}` : head
}

/** "Aisha Bello matched this to RCT-0031 at 14:02." */
export function lineNotOpenMessage(by: string, what: string, when: string): string {
  return `${by} matched this to ${what} at ${when}.`
}

/** The balance check chip: "Agrees with the bank" or "Differs by ₦45,000.00". */
export function balanceCheckWords(
  b:
    | { state: 'agrees' | 'differs'; difference: string; currency: Currency }
    | { state: 'unavailable'; words: string },
): string {
  if (b.state === 'unavailable') return b.words
  if (b.state === 'agrees') return 'Agrees with the bank'
  return `Differs by ${moneyText(b.difference.replace(/^-/, ''), b.currency)}`
}

/** "The books for Victoria Gardens Dev. Ltd haven't started yet". */
export const booksNotStartedWords = (company: string) =>
  `The books for ${company} haven't started yet`

/** The continuity warning (plan §2 rule 4). */
export function continuityWords(
  opening: string,
  lastClosing: string,
  lastPeriodTo: string,
  currency: Currency,
): string {
  return `This statement starts at ${moneyText(opening, currency)}; the last one ended at ${moneyText(lastClosing, currency)} on ${auditDateText(lastPeriodTo)}. Lines may be missing.`
}

/** The direction each **Record bank item** template takes (spec line 172, plan §2 rule 10). */
export const BANK_ITEM_DIRECTIONS: Readonly<Record<BankItemKind, 'credit' | 'debit'>> = {
  interest_received: 'credit',
  bank_charges: 'debit',
  wht_deducted: 'debit',
}

/** The entry's description and source label: "Bank charges · Wema Bank ··6789 · 28 Dec 2026". */
export function bankItemDescription(kind: BankItemKind, account: string, lineOn: string): string {
  return `${BANK_ITEM_LABELS[kind]} · ${account} · ${dueDateText(lineOn)}`
}

/** The toast: "Bank charges recorded · JE-0262". */
export const bankItemRecordedNotice = (kind: BankItemKind, journal: string) =>
  `${BANK_ITEM_LABELS[kind]} recorded · ${journal}`

/** A matched line's words for a bank item or a clearing journal. */
export function notBuyerMatchWords(
  match: 'bank_item' | 'journal',
  o: { kind?: BankItemKind | null; journal: string | null; by: string },
): string {
  const je = o.journal ?? 'a journal'
  if (match === 'bank_item') {
    return `${o.kind ? BANK_ITEM_LABELS[o.kind] : 'Bank item'} recorded as ${je} by ${o.by}`
  }
  return `Cleared with ${je} by ${o.by}`
}

/** "Paystack · ₦150,000.00 · 2 Jan 2027": what a clearing journal clears, in its sheet. */
export function clearsLabel(
  kind: 'unmatched' | 'statement_line',
  o: { amount: string; currency: Currency; on: string; account?: string },
): string {
  const head = kind === 'unmatched' ? 'Paystack' : (o.account ?? 'Bank statement line')
  return `${head} · ${moneyText(o.amount, o.currency)} · ${dueDateText(o.on)}`
}

export const STATEMENT_MESSAGES = {
  account_not_bank:
    "Statements are imported into bank accounts. Paystack's account reads its own settlements.",
  account_archived: 'This account is archived. Restore it to import a statement.',
  rows_unread: (n: number) =>
    `${n} ${n === 1 ? "line can't" : "lines can't"} be read. Skip them or fix the file.`,
  period_to_invalid: "Pick a day on or after the statement's last line, and not after today.",
  closing_needed: "Enter the statement's closing balance.",
  undo_matched: (n: number) =>
    `${n} ${n === 1 ? 'line is' : 'lines are'} already matched. Undo isn't possible.`,
  undo_journal: (n: number) =>
    `${n} ${n === 1 ? 'journal names a line' : 'journals name lines'} on this statement. Undo isn't possible.`,
  undo_expired: 'Undo is possible for 7 days after the import. Use a reversal instead.',
  line_before_start: 'This line is in the opening balances. It can only be linked to a receipt.',
  line_before_start_item:
    'This line is in the opening balances, on or before the day the books start: there is nothing to record.',
  line_direction: 'This line is money out. Only money in becomes a receipt.',
  changed: 'Changed since you looked; check it again.',
  sale_other_company: "That sale is in another company. Pick one of this company's sales.",
  receipt_not_candidate:
    "That receipt isn't this line: it must be into this account, for the same amount, within 3 days.",
  settlement_not_candidate:
    "That settlement isn't this line: it must be into this account, for the same amount, within 2 days.",
  books_not_started: (company: string) => `Start ${company}'s books first.`,
  /** The line path never records over a possible duplicate: the person links it instead. */
  duplicate_link: (receipt: string) =>
    `${receipt} has the same reference and amount. If it is this line, link it to ${receipt}.`,
  may_be_recorded: (receipt: string) => `${receipt} may be this line; check it again.`,
  // Not buyer money (PR 2; decision 0095).
  template_direction: (kind: BankItemKind) =>
    BANK_ITEM_DIRECTIONS[kind] === 'credit'
      ? `${BANK_ITEM_LABELS[kind]} is money in. This line is money out.`
      : `${BANK_ITEM_LABELS[kind]} is money out. This line is money in.`,
  fx_rate_missing: (currency: string, on: string) =>
    `Add the ${currency} rate for ${dueDateText(on)} first.`,
  fx_after_line:
    "The rate's date can't be after the bank's day for this line. Pick that day or an earlier one.",
  clearing_waiting: (by: string) =>
    `A journal to clear this, drafted by ${by}, is waiting for approval.`,
  clearing_drafted: (by: string) =>
    `A journal to clear this is already drafted by ${by}. Open that draft, or discard it first.`,
  clearing_before: (on: string) =>
    `Date the journal on or after ${dueDateText(on)}, the day the money came in.`,
  clears_fixed: "A journal's clearing line is set when it is drafted and can't change.",
  clears_not_open: 'This is already matched or cleared. Discard the journal.',
  clears_not_posted: "This money isn't in the books yet. Try again once the books have caught up.",
  clears_line_changed: "The clearing line doesn't match what it clears any more.",
} as const
