import { dueDateText } from '../payments/words'
import { addDays } from '../projects/days'
import {
  type AccountClass,
  type LedgerDimension,
  POSTING_ROLE_LABELS,
  type PostingRole,
  type WorkedOutKind,
} from './enums'
import { monthLabel, monthName, monthsText, spanLabel } from './month-lock'

// The chart of accounts' words (Finance slice 2 plan §4, §6): class names on screen, and the
// refusals the API sends, so the server and the web say the same thing. "Company", never "entity".

/** The class as a group heading: "Assets" … "Costs". */
export const ACCOUNT_CLASS_LABELS: Readonly<Record<AccountClass, string>> = {
  asset: 'Assets',
  liability: 'Liabilities',
  equity: 'Equity',
  income: 'Income',
  expense: 'Costs',
}

/** "Codes starting 6 are costs. Pick Costs or another code." */
export function codeRangeMessage(code: string, expected: AccountClass): string {
  const label = ACCOUNT_CLASS_LABELS[expected]
  return `Codes starting ${code.slice(0, 1)} are ${label.toLowerCase()}. Pick ${label} or another code.`
}

/** "Code 6150 is already used by Insurance." */
export const codeTakenMessage = (code: string, usedBy: string | null): string =>
  usedBy ? `Code ${code} is already used by ${usedBy}.` : `Code ${code} is already used.`

/** "Vento Real Estate posts buyer money held here, so it stays." */
export const roleAccountMessage = (role: PostingRole | null): string =>
  role
    ? `Vento Real Estate posts ${POSTING_ROLE_LABELS[role]} here, so it stays.`
    : 'Vento Real Estate posts to this account, so it stays.'

/** "Victoria Gardens Dev. Ltd has ₦1,250,000.00 on this account. Move it first." */
export const hasBalanceMessage = (company: string, amount: string): string =>
  `${company} has ${amount} on this account. Move it first.`

export const BANK_CHILD_RENAME_MESSAGE =
  'This account belongs to a bank account. Change the bank account in Bank accounts instead.'

/** "Wema Bank ··6789 keeps its own ledger account while the bank account exists." */
export const bankChildKeptMessage = (bank: string): string =>
  `${bank} keeps its own ledger account while the bank account exists.`

/** "Wema Bank ··6789's own ledger account can't be restored here. Ask Vento Real Estate support." */
export const bankChildRestoreMessage = (bank: string): string =>
  `${bank}'s own ledger account can't be restored here. Ask Vento Real Estate support.`

/** Posting to a bank account whose own ledger account is archived (roles.ts). */
export const bankChildArchivedMessage = (account: string): string =>
  `${account} is archived in the chart of accounts, so this can't be recorded. Ask Finance or Vento Real Estate support to restore it.`

export const LEDGER_NOT_SET_UP_MESSAGE =
  "This company's books aren't set up yet. Open Accounting first, then try again."

export const CHART_STALE_MESSAGE = 'Someone changed this account. Check it and try again.'

export const CHART_ALL_COMPANIES_MESSAGE =
  'The chart is shared by every company. Ask someone with access to all companies to change it.'

/** The chart's refusal with an owner to ask by name. */
export const chartAllCompaniesMessage = (ownerName: string | null): string =>
  ownerName
    ? `The chart is shared by every company. Ask ${ownerName} (owner) to change it.`
    : CHART_ALL_COMPANIES_MESSAGE

export const COMPANY_LEVEL_MESSAGE =
  "Accounting is kept per company, so it isn't available to people limited to projects."

// Finance slice 3: starting the books (plan §4, §5, spec UI copy). Each names the company.

/**
 * The start refusal, for any record dated on or before the start once the opening balances are
 * sent: "Books for Victoria Gardens Dev. Ltd in Vento Real Estate start on 1 Dec 2026. Date it
 * later, or ask your accountant to adjust the opening balances."
 */
export const booksBeforeStartMessage = (company: string, firstDayText: string): string =>
  `Books for ${company} in Vento Real Estate start on ${firstDayText}. Date it later, or ask your accountant to adjust the opening balances.`

export const OPENING_SENT_MESSAGE =
  'These opening balances are waiting for approval. Cancel the request to change them.'

export const OPENINGS_CHANGED_MESSAGE =
  'The opening balances changed since they were sent. Check them and send again.'

export const OPENINGS_LOCKED_MESSAGE = "Opening balances can't change once a month is locked."

export const PROJECT_NEEDED_MESSAGE = 'Pick the project for this line.'

/** "Debits and credits differ by ₦50,000.00." */
export const notBalancedMessage = (differenceText: string): string =>
  `Debits and credits differ by ${differenceText}.`

/**
 * A typed line on a control account (plan Q5): the four worked-out accounts say where their
 * figure comes from; trade payables points at accrued expenses; the rest say Vento posts them.
 */
export function controlAccountMessage(code: string, name: string): string {
  if (code === '2200')
    return 'Buyer money held is worked out by Vento Real Estate from your receipts.'
  if (code === '2210') {
    return 'Buyer charges held is worked out by Vento Real Estate from your receipts.'
  }
  if (code === '2220') {
    return 'Refunds payable is worked out by Vento Real Estate from your refunds.'
  }
  if (code === '2120') {
    return 'Goods received not billed is worked out by Vento Real Estate from your deliveries.'
  }
  if (code === '2100') {
    return 'Trade payables is posted by Vento Real Estate. Use accrued expenses for invoices still unpaid at the start.'
  }
  return `${name} is posted by Vento Real Estate, so it can't be typed into the opening balances.`
}

/** Why an imported trial balance row on a worked-out account is left out. */
export function workedOutSkippedMessage(kind: WorkedOutKind): string {
  const from = { refunds_payable: 'refunds', goods_not_billed: 'deliveries' } as const
  return `Worked out by Vento Real Estate from your ${kind in from ? from[kind as keyof typeof from] : 'receipts'}`
}

/** A register import (or its Undo) while the company's opening balances wait for approval (Q1). */
export const openingsWaitingMessage = (company: string, undo: boolean): string =>
  undo
    ? `Opening balances for ${company} are waiting for approval. Undo this import after they're approved, or cancel the request.`
    : `Opening balances for ${company} are waiting for approval. Import paid to date after they're approved, or cancel the request.`

// Finance slice 3 PR 2: the catch-up's stop (plan §6, owner Q4). The banner reads "Posting stopped
// at {label}: {message} Fix it and Vento Real Estate carries on."

/** "1101 Wema Bank ··6789 is switched off for Victoria Gardens Dev. Ltd." */
export const accountSwitchedOffMessage = (account: string, company: string): string =>
  `${account} is switched off for ${company}.`

/** "1101 Wema Bank ··6789 is archived in the chart of accounts." */
export const accountArchivedMessage = (account: string): string =>
  `${account} is archived in the chart of accounts.`

/** A failure with no words of its own; the error is logged without personal data. */
export const catchUpUnexpectedMessage = (label: string): string =>
  `Something went wrong posting ${label}. Vento Real Estate support has been told.`

/** Try again before the books have started. */
export const catchUpNotStartedMessage = (company: string): string =>
  `The books for ${company} haven't started yet, so there is nothing to post.`

/** "6150 Insurance isn't switched on for Victoria Gardens Dev. Ltd." (no row for the company). */
export const accountNotOnMessage = (account: string, company: string): string =>
  `${account} isn't switched on for ${company}.`

// Finance slice 3 PR 3: opening balances' own refusals and warnings.

export const START_NOT_SET_MESSAGE = 'Pick the start date in Books settings first.'

export const NOTHING_TO_SEND_MESSAGE =
  'Add at least one balance from your old books before sending.'

export const OPENINGS_POSTED_MESSAGE =
  'These opening balances are posted. Adjust opening balances to change them.'

export const TOO_MANY_LINES_MESSAGE =
  'These opening balances have more lines than one entry can hold. Ask Vento Real Estate support to split them.'

export const FX_NEEDED_MESSAGE = 'Enter the rate, its source and date for this foreign account.'

export const FX_NOT_NEEDED_MESSAGE = 'Leave the rate out: this account is in naira.'

export const COUNTERPARTY_NEEDED_MESSAGE = 'Pick the other company for this line.'

/** "Pick a project of Victoria Gardens Dev. Ltd." */
export const projectOfCompanyMessage = (company: string): string => `Pick a project of ${company}.`

/** "6150 Insurance isn't on for Victoria Gardens Dev. Ltd." (or archived). */
export const accountOffForCompanyMessage = (account: string, company: string): string =>
  `${account} isn't on for ${company}.`

/**
 * Send's warning about imports dated after the start: "Paid to date from sales-register.xlsx
 * (Victoria Gardens Phase 2) is as at 12 Dec 2026, after the start. It counts in buyer money held
 * at 30 Nov 2026. Undo the import or move the start first if that's wrong."
 */
export const lateOpeningsWarning = (
  imports: readonly { fileName: string; projectName: string; asAtText: string }[],
  startText: string,
): string | null => {
  if (imports.length === 0) return null
  const named = imports.map((i) => `${i.fileName} (${i.projectName}) is as at ${i.asAtText}`)
  return `Paid to date from ${named.join('; ')}, after the start. It counts in buyer money held at ${startText}. Undo the import or move the start first if that's wrong.`
}

/** "JE-0241": a journal entry's number in its company's books (decision 0065). */
export const journalRef = (n: number): string => `JE-${String(n).padStart(4, '0')}`

/** Adjust before the books start: the first round starts them. */
export const adjustNotStartedMessage = (company: string): string =>
  `The books for ${company} haven't started yet. Send the opening balances for approval first.`

export const COUNTERPARTY_INVALID_MESSAGE = 'Pick another company of the group.'

/** Only the due-from and due-to related companies accounts name the other company. */
export const COUNTERPARTY_NOT_TAKEN_MESSAGE =
  "This account doesn't take another company. Clear the other company, or pick Due from or Due to related companies."

/** "Pick the bank account itself, not 1150 Bank: foreign." */
export const bankParentMessage = (account: string): string =>
  `Pick the bank account itself, not ${account}.`

export const AMOUNT_ZERO_MESSAGE = 'This comes to ₦0.00 at that rate. Check the amount and rate.'

/** "A rate dated after 30 Nov 2026 can't value a balance at the start. Use the rate on 30 Nov 2026." */
export const fxAfterStartMessage = (startText: string): string =>
  `A rate dated after ${startText} can't value a balance at the start. Use the rate on ${startText}.`

/** Words for the dimensions an account can need, as a person reads them. */
const DIMENSION_WORDS: Record<LedgerDimension, string> = {
  project: 'project',
  phase: 'phase',
  subscription: 'sale',
  contact: 'buyer or vendor',
  counterparty_entity: 'other company',
  bank_account: 'bank account',
}

/**
 * "1460 Phase costs needs a phase, which opening balances can't carry." Manual journals say
 * "which manual journals can't carry".
 */
export const dimensionNotCarriedMessage = (
  account: string,
  dimension: LedgerDimension,
  carrier = 'opening balances',
): string => `${account} needs a ${DIMENSION_WORDS[dimension]}, which ${carrier} can't carry.`

/** A trial balance row naming a company that isn't in the group. */
export const otherCompanyUnknownMessage = (name: string): string =>
  `No company called “${name}” in this organization.`

/**
 * The warning beside foreign lines whose rate isn't dated the start: "The rate for 1150-01 is
 * dated 28 Nov 2026. The closing rate at 30 Nov 2026 is the usual policy for a bank balance."
 */
export const rateNotAtStartWarning = (
  lines: readonly { code: string; rateDateText: string }[],
  startText: string,
): string | null => {
  if (lines.length === 0) return null
  const named = lines.map((l) => `${l.code} is dated ${l.rateDateText}`)
  return `The rate for ${named.join('; ')}. The closing rate at ${startText} is the usual policy for a bank balance.`
}

/** The undone_covered entry's description: "Sales register import undone (was in JE-0001)". */
export const undoneCoveredDescription = (openingRef: string | null): string =>
  openingRef
    ? `Sales register import undone (was in ${openingRef}, the opening balances)`
    : 'Sales register import undone (was in the opening balances)'

// Finance slice 4: the ledger views (plan §4, §5, §7; spec UI copy). Dates and amounts come in
// already worded ("12 Dec 2026", "₦29,750,000.00"), so this file stays free of decimal.js.

/** Under every Journals header: JE numbers follow posting order, not dates (decision 0065). */
export const JOURNALS_ORDER_NOTE = 'Numbered in the order posted'

export const POSTED_AUTOMATICALLY = 'Posted automatically'

/** "Posted 12 Dec 2026, 10:41 by Aisha Bello", or "Posted automatically". */
export const postedByText = (atText: string, by: string | null): string =>
  by ? `Posted ${atText} by ${by}` : POSTED_AUTOMATICALLY

/** "Approved by Olumide Bankole" (the opening entry). */
export const approvedByText = (name: string): string => `Approved by ${name}`

export const ENTRY_BALANCED = 'Balanced'

export const JOURNALS_EMPTY =
  'No entries yet. Entries appear here as receipts, refunds and goods received are recorded.'
export const JOURNALS_FILTERED_EMPTY = 'No entries match these filters'
export const JOURNALS_SEARCH_PLACEHOLDER = 'JE, RCT, GRN or SUB number'
export const JOURNALS_SEARCH_HINT = 'Search by a JE, RCT, GRN or SUB number, like RCT-0031.'
export const ENTRY_NOT_FOUND = "This entry isn't in this company's books."

export const PERIOD_ORDER_MESSAGE = 'The start of the period is after its end.'
/** A trial balance asked for before the books begin. */
export const booksStartOnText = (day: string): string =>
  `The books in Vento Real Estate start with the opening balances on ${day}. Pick that day or later.`

/** A period that needs both ends (the account ledger) with one left empty. */
export const PERIOD_BOTH_MESSAGE = 'Enter both dates, From and To.'

/** The source chips' words. */
export const JOURNAL_SOURCE_LABELS = {
  receipts: 'Receipts',
  refunds: 'Refunds',
  goods: 'Goods received',
  openings: 'Opening balances',
  manual: 'Manual',
} as const

// Source labels (plan §5 "Sources"). Each names the record by its reference; a reversal names the
// same record (its description and Reversal badge already say what happened to it).

export const receiptSourceLabel = (ref: string): string => `Receipt ${ref}`

export const refundDueSourceLabel = (saleRef: string): string => `Refund due · ${saleRef}`

export const refundPaidSourceLabel = (saleRef: string): string => `Refund paid · ${saleRef}`

export const grnSourceLabel = (ref: string): string => `Goods received ${ref}`

/** Finance slice 8: "Bill BILL-0001" (the void's mirror names the same bill). */
export const billSourceLabel = (bill: string): string => `Bill ${bill}`

/** A register import's opening; `null` once its Undo removed the sale (decision 0066). */
export const openingPositionSourceLabel = (saleRef: string | null, undone: boolean): string => {
  if (saleRef === null) return 'Sales register import · removed by import undo'
  return undone ? `Sales register import undone · ${saleRef}` : `Sales register import · ${saleRef}`
}

/** Round 1 is "Opening balances"; later rounds "Opening balances adjustment 2". */
export const openingBalanceSourceLabel = (round: number): string =>
  round <= 1 ? 'Opening balances' : `Opening balances adjustment ${round}`

export const MANUAL_JOURNAL_SOURCE_LABEL = 'Manual journal'

/** A source row that isn't there any more (no link). */
export const REMOVED_SOURCE_LABEL = 'Record removed'

// Reversal sentences (plan §2 "Reversal states").

/** On a mirrored original: "Reversed by JE-0230 on 9 Jan 2027". */
export const reversedByText = (number: string, onText: string): string =>
  `Reversed by ${number} on ${onText}`

/** On a mirror: "Reverses JE-0214 of 12 Dec 2026". */
export const reversesText = (number: string, ofText: string): string =>
  `Reverses ${number} of ${ofText}`

/**
 * A reversal posted fresh: "Reverses receipt RCT-0007 of 28 Nov 2026, which is in the opening
 * balances (JE-0001). Posted as a new entry because there is no entry to mirror."
 */
export const coveredReversalText = (
  label: string,
  onText: string,
  openingNumber: string | null,
): string =>
  `Reverses ${label} of ${onText}, which is in the opening balances${openingNumber ? ` (${openingNumber})` : ''}. Posted as a new entry because there is no entry to mirror.`

/**
 * A Paystack receipt's reversal posted fresh (Finance slice 13; owner, 31 Dec 2026): "Reverses
 * RCT-0212 (JE-0140), which came through Paystack. Paystack still holds the money, so it moves to
 * suspense and is back in Unmatched money in to be matched again."
 */
export const paystackReversalText = (
  kind: 'to_suspense' | 'to_gateway',
  receiptNumber: string,
  recordedNumber: string | null,
): string => {
  const head = `Reverses ${receiptNumber}${recordedNumber ? ` (${recordedNumber})` : ''}`
  return kind === 'to_suspense'
    ? `${head}, which came through Paystack. Paystack still holds the money, so it moves to suspense and is back in Unmatched money in to be matched again.`
    : `${head}, which was matched from Unmatched money in. It doesn't go back in the queue, so the money comes out of Paystack clearing.`
}

/**
 * On an original a live reversal posted first: "Posted together with its reversal JE-0102:
 * RCT-0057 was reversed before the catch-up reached it."
 */
export const postedWithReversalText = (reversalNumber: string, ref: string): string =>
  `Posted together with its reversal ${reversalNumber}: ${ref} was reversed before the catch-up reached it.`

/**
 * On that reversal, worded by its source type: "Its receipt posted just before it as JE-0101, out
 * of date order." / "Its goods received posted just before it as JE-0101, out of date order."
 */
export const postedEarlyForText = (source: 'receipt' | 'grn', originalNumber: string): string =>
  `Its ${source === 'grn' ? 'goods received' : 'receipt'} posted just before it as ${originalNumber}, out of date order.`

// The books notice (plan §7 `BooksNotice`), per state.

export const booksNotStartedText = (company: string): string =>
  `${company}'s books haven't started in Vento Real Estate.`

/** The books notice, to someone who can't start them. */
export const BOOKS_ASK_TO_START = 'Ask your accountant to start them in Books settings.'

export const booksSentText = (company: string): string =>
  `Opening balances for ${company} are waiting for approval. Nothing posts until they're approved.`

/** "Still posting records since 1 Dec 2026 · 120 of 214. Figures will change until it's done." */
export const booksPostingText = (firstDayText: string, done: number, total: number): string =>
  `Still posting records since ${firstDayText} · ${done} of ${total}. Figures will change until it's done.`

/** "Posting stopped at receipt RCT-0057, so these figures are missing 94 records." */
export const booksStoppedText = (label: string, missing: number): string =>
  `Posting stopped at ${label}, so these figures are missing ${missing} ${missing === 1 ? 'record' : 'records'}.`

// The trial balance and the account ledger (plan §7).

export const DEBITS_EQUAL_CREDITS = 'Debits equal credits'

/** "Debits and credits differ by ₦50,000.00." Never hidden, though 0090's guard prevents it. */
export const tbDifferenceText = (differenceText: string): string =>
  `Debits and credits differ by ${differenceText}`

/** "Opening at 1 Dec 2026, the books' first day" or "Opening at 1 Jan 2027". */
export const tbOpeningText = (fromText: string, booksFirstDay: boolean): string =>
  booksFirstDay ? `Opening at ${fromText}, the books' first day` : `Opening at ${fromText}`

/** Until slice 6: "December 2026 isn't locked yet. Figures can still change." */
export const notLockedText = (monthText: string): string =>
  `${monthText} isn't locked yet. Figures can still change.`

/** The retained earnings row: "Includes ₦X result of earlier years". */
export const earlierYearsText = (amountText: string): string =>
  `Includes ${amountText} result of earlier years`

export const OPENING_EQUITY_NOT_NIL = 'Opening balance equity should be nil'

export const balanceBroughtForwardText = (amountText: string): string =>
  `Balance brought forward ${amountText}`

export const PICK_AN_ACCOUNT = 'Pick an account to see its lines.'

/** "No entries on 1100-01 Wema Bank ··6789 from 1 to 25 Dec 2026." */
export const accountEmptyText = (account: string, periodText: string): string =>
  `No entries on ${account} ${periodText}.`

export const ACCOUNT_OFF_IN_COMPANY = 'Off in this company'

export const NO_CURRENCY_AMOUNT = 'No currency amount (adjustment)'

export const AT_BOOKED_RATES = 'at booked rates'

/**
 * A foreign bank balance once revalued (Finance slice 7, decision 0078): "at the 31 Dec 2026
 * rate", or "revalued 31 Dec 2026, later money at booked rates" when money moved after the run.
 * `AT_BOOKED_RATES` stays for accounts never revalued.
 */
export const revaluedWords = (on: string, laterBooked: boolean): string =>
  laterBooked
    ? `revalued ${dueDateText(on)}, later money at booked rates`
    : `at the ${dueDateText(on)} rate`

/** A foreign balance's naira, said once: revalued, or at booked rates (never revalued). */
export const foreignNairaWords = (r: {
  revaluedOn: string | null
  laterBooked: boolean
}): string => (r.revaluedOn ? revaluedWords(r.revaluedOn, r.laterBooked) : AT_BOOKED_RATES)

/** The exports' amounts row for foreign money (Finance slice 7). */
export const EXPORT_BOOKED_RATES = 'at booked rates, adjusted at each revaluation'

/** "Narrow the dates to export. This period has 64,210 lines." */
export const tooManyLinesToExportMessage = (countText: string): string =>
  `Narrow the dates to export. This period has ${countText} lines.`

/** Bank accounts, before the company's books start. */
export const BALANCES_ONCE_STARTED = 'Balances show once the books start'

// Finance slice 5: manual journals (plan §4–§7, spec UI copy, decision 0074).

/** The control accounts whose figures belong to a sale or a delivery: never typed by hand (Q2). */
const SOURCE_ONLY_CONTROL: Readonly<Record<string, string>> = {
  '2200': 'Use the receipt or refund instead.',
  '2210': 'Use the receipt or refund instead.',
  '2220': 'Use the refund instead.',
  '2120': 'Record the delivery in goods received instead.',
}

/**
 * A manual line on a control account by someone without Accounting approve: "Buyer money held is
 * posted by Vento Real Estate. Use the receipt or refund instead." / "Trade payables is posted by
 * Vento Real Estate. Ask someone with Accounting approve to post this."
 */
export function manualControlMessage(code: string, name: string): string {
  const instead = SOURCE_ONLY_CONTROL[code] ?? 'Ask someone with Accounting approve to post this.'
  return `${name} is posted by Vento Real Estate. ${instead}`
}

export const MANUAL_JOURNALS_CARRIER = 'manual journals'

export const DRAFT_SENT_MESSAGE =
  'This journal is waiting for approval. Cancel the request to change it.'

export const DRAFT_POSTED_MESSAGE = 'This journal is posted. Reverse it to undo it.'

export const DRAFT_DISCARDED_MESSAGE = "This draft was discarded, so it can't change."

export const DRAFT_STALE_MESSAGE = 'Someone changed this draft. Reload to see their changes.'

export const JOURNAL_DATE_IN_FUTURE_MESSAGE = 'Pick today or an earlier day.'

export const TOO_FEW_LINES_MESSAGE = 'A journal needs at least two lines.'

/** Drafting before the company's books start. */
export const journalBooksNotStartedMessage = (company: string): string =>
  `${company}'s books haven't started in Vento Real Estate, so journals can't be drafted yet.`

/** "Use a rate dated on or before 12 Dec 2026, the journal's date." */
export const fxAfterJournalDateMessage = (dateText: string): string =>
  `Use a rate dated on or before ${dateText}, the journal's date.`

/** The reason field on a control journal: "Why this journal posts to Trade payables". */
export const controlReasonLabel = (accountName: string): string =>
  `Why this journal posts to ${accountName}`

/** Its helper: "Trade payables is normally posted by Vento Real Estate. Your approver sees this." */
export const controlReasonHelper = (accountName: string): string =>
  `${accountName} is normally posted by Vento Real Estate. Your approver sees this.`

/** Sending a control journal without a reason. */
export const controlReasonNeededMessage = (accountName: string): string =>
  `Say why this journal posts to ${accountName}.`

/** Who can't approve a journal (plan §5 `excluded`). */
export const JOURNAL_DRAFTER_EXCLUDED = 'You drafted this journal, so someone else approves it.'
export const JOURNAL_SENDER_EXCLUDED = 'You sent this journal, so someone else approves it.'

/** "You drafted JE-0231, so someone else approves its reversal." */
export const reversalDrafterExcluded = (number: string): string =>
  `You drafted ${number}, so someone else approves its reversal.`

/** "You sent JE-0231 for approval, so someone else approves its reversal." */
export const reversalSenderExcluded = (number: string): string =>
  `You sent ${number} for approval, so someone else approves its reversal.`

/** "You changed JE-0231 before it was sent, so someone else approves its reversal." */
export const reversalEditorExcluded = (number: string): string =>
  `You changed ${number} before it was sent, so someone else approves its reversal.`

/** Execute found something moved since the journal was sent (the maker, the draft, a project). */
export const JOURNAL_CHANGED_MESSAGE =
  'Something about this journal changed after it was sent. Check it and send again.'

/** "1240 Prepayments was archived or switched off for Victoria Gardens Dev. Ltd after this journal was sent. Change the line and send again." */
export const journalAccountOffMessage = (account: string, company: string): string =>
  `${account} was archived or switched off for ${company} after this journal was sent. Change the line and send again.`

/**
 * An account that needs a detail its line doesn't carry, found when the approval lands (the
 * requirement changed after it was sent): "Pick the other company for 1710 Due from related
 * companies, then send again."
 */
export const pickDimensionThenSendMessage = (account: string, dimension: LedgerDimension): string =>
  `Pick the ${DIMENSION_WORDS[dimension]} for ${account}, then send again.`

/** The maker lost Accounting approve with a control line waiting. */
export const journalControlLostMessage = (accountName: string): string =>
  `Posting to ${accountName} needs Accounting approve, which the person who sent this no longer has. Ask someone with it to send the journal again.`

/** The approver's toast, replacing the engine's "… approved": "JE-0231 posted for Victoria Gardens Dev. Ltd". */
export const journalPostedNotice = (number: string, company: string): string =>
  `${number} posted for ${company}`

/** A journal's request description (the inbox title). */
export const postJournalTitle = (description: string): string => `Post journal · ${description}`

/** A reversal's request title: "Reverse JE-0231 · Prepaid site insurance". */
export const reverseJournalTitle = (number: string, description: string): string =>
  `Reverse ${number} · ${description}`

/** "+ 14 more lines", after the first 20 on the approval. */
export const moreLinesText = (n: number): string => `+ ${n} more ${n === 1 ? 'line' : 'lines'}`

/** The drafter on the entry: "Drafted by Tunde Ola". */
export const draftedByText = (name: string): string => `Drafted by ${name}`

/** Reversing a reversal: "JE-0240 reverses another entry, so it can't be reversed." */
export const isReversalMessage = (number: string): string =>
  `${number} reverses another entry, so it can't be reversed.`

/** "JE-0231 is already reversed by JE-0240." */
export const alreadyReversedMessage = (number: string, by: string): string =>
  `${number} is already reversed by ${by}.`

export const REVERSAL_WAITING_MESSAGE =
  'A reversal of this journal is waiting for approval. Cancel that request first.'

/** "Date the reversal on or after 12 Dec 2026, the journal's date." */
export const beforeOriginalMessage = (dateText: string): string =>
  `Date the reversal on or after ${dateText}, the journal's date.`

/** "1240 Prepayments was archived. Restore it to reverse this journal." */
export const reverseAccountOffMessage = (account: string): string =>
  `${account} was archived. Restore it to reverse this journal.`

/** "1240 Prepayments is switched off for Victoria Gardens Dev. Ltd. Switch it back on to reverse this journal." */
export const reverseAccountSwitchedOffMessage = (account: string, company: string): string =>
  `${account} is switched off for ${company}. Switch it back on to reverse this journal.`

/**
 * An account that needs a detail the original line doesn't name (the requirement came later):
 * a reversal mirrors line for line, so it can't add one.
 */
export const reverseDimensionMessage = (account: string, dimension: LedgerDimension): string =>
  `${account} now needs the ${DIMENSION_WORDS[dimension]}, which this journal's line doesn't name, so it can't be reversed. Post a correcting journal instead.`

/** Execute found the journal, its company or the requester moved since the reversal was asked for. */
export const REVERSAL_CHANGED_MESSAGE =
  'Something about this journal changed after its reversal was asked for. Check it and ask again.'

/** The approver's toast for a reversal: "JE-0240 reverses JE-0231". */
export const journalReversedNotice = (reversal: string, original: string): string =>
  `${reversal} reverses ${original}`

/** Journals' empty drafts chip. */
export const DRAFTS_EMPTY = 'No drafts. New journal starts one.'

/** The journal sheet's description placeholder. */
export const JOURNAL_DESCRIPTION_PLACEHOLDER =
  "What it's for, like Prepaid site insurance, Jan–Jun 2027"

// Between companies (plan §7).

export const BETWEEN_COMPANIES_NOTE = "Each company's own books, not consolidated."

export const BETWEEN_COMPANIES_EMPTY =
  'Nothing owed between companies yet. Journal lines on Due from or Due to related companies show here.'

export const BETWEEN_AGREES = 'Agrees'

/** "Differs by ₦2,500,000.00" */
export const betweenDiffersText = (amountText: string): string => `Differs by ${amountText}`

/** "1 pair involves a company outside your access." */
export const hiddenPairsText = (n: number): string =>
  n === 1
    ? '1 pair involves a company outside your access.'
    : `${n} pairs involve a company outside your access.`

/**
 * Where an untagged intercompany balance came from. Neither can be moved by a later posting: since
 * 0100 every line on these accounts names a company, so neither an offsetting line nor a mirror
 * of the old one can be written. The words say so rather than offer a fix that would be refused.
 */
export type UntaggedSource = 'opening_balance' | 'posted'

/**
 * "₦12,000,000.00 on Due from related companies in Parkview Homes Ltd came in with the opening
 * balances without naming the other company, so no pair counts it. Check it against the other
 * company's books by hand."
 */
export const untaggedText = (
  amountText: string,
  account: string,
  company: string,
  source: UntaggedSource,
): string =>
  source === 'opening_balance'
    ? `${amountText} on ${account} in ${company} came in with the opening balances without naming the other company, so no pair counts it. Check it against the other company's books by hand.`
    : `${amountText} on ${account} in ${company} was posted without naming the other company, so no pair counts it. Check it against the other company's books by hand.`

/** A pair with a side not started: "Can't compare until Parkview Homes Ltd's books start." */
export const betweenCantCompareText = (company: string): string =>
  `Can't compare until ${company}'s books start.`

/** "Parkview Homes Ltd's books haven't started." */
export const betweenNotStartedText = (company: string): string =>
  `${company}'s books haven't started.`

/** A line's naira, at its rate, past what the ledger holds (₦999,999,999,999.99). */
export const LINE_TOO_LARGE_MESSAGE =
  'This amount is too large for one line. Enter ₦999,999,999,999.99 or less in naira.'

/** The debits (or credits) together past what the ledger holds: split it into two journals. */
export const TOTALS_TOO_LARGE_MESSAGE =
  'These lines add up to more than ₦999,999,999,999.99. Split them into two journals.'

/** Someone who changed the draft before it was sent (decision 0074, owner Q8). */
export const JOURNAL_EDITOR_EXCLUDED = 'You changed this journal, so someone else approves it.'

/** "Sent to Finance or Owner for approval": a send repeated after it landed. */
export const JOURNAL_ALREADY_SENT_MESSAGE = 'This journal was already sent for approval.'

/** "Drafted by Tunde Ola · approved by Aisha Bello" on a manual journal's entry (slice 5). */
export const draftedAndApprovedText = (draftedBy: string, approvedBy: string | null): string =>
  approvedBy ? `${draftedByText(draftedBy)} · approved by ${approvedBy}` : draftedByText(draftedBy)

// Finance slice 6: month locking (plan §4, spec UI copy "Month locking" and "Locked / start
// refusals"). Each names the company; the month typed first, then the month after the lock.

/** The month alone when it is in `sameYearAs`'s year, else with its year ("January 2027"). */
const monthIn = (day: string, sameYearAs: string): string =>
  day.slice(0, 4) === sameYearAs.slice(0, 4) ? monthName(day) : monthLabel(day)

/**
 * A record dated in a locked month: "October 2026 is locked for Victoria Gardens Dev. Ltd. Date it
 * in November or ask for October to be reopened." With no date known: "That month is locked for
 * … Date it in November or ask for it to be reopened."
 */
export function monthLockedMessage(
  company: string,
  on: string | null,
  lockedThrough: string,
): string {
  const open = addDays(lockedThrough, 1)
  if (!on) {
    return `That month is locked for ${company}. Date it in ${monthIn(open, lockedThrough)} or ask for it to be reopened.`
  }
  return `${monthLabel(on)} is locked for ${company}. Date it in ${monthIn(open, on)} or ask for ${monthName(on)} to be reopened.`
}

/** A hint with no lock day at all (an older or stray shape): the same advice, no dates. */
export const monthLockedNoDayMessage = (company: string): string =>
  `That month is locked for ${company}. Date it later or ask for it to be reopened.`

/**
 * A register import (or its Undo) once a month after the start is locked: "Victoria Gardens Dev.
 * Ltd's books are locked through 31 Dec 2026. Record this money as receipts, or ask for December
 * to be reopened." The month named is the first after the start: openings are dated the start,
 * so only reopening from there lets them post.
 */
export function openingPositionsLockedMessage(
  company: string,
  lockedThrough: string,
  startOn: string | null,
): string {
  const from = startOn ? addDays(startOn, 1) : lockedThrough
  return `${company}'s books are locked through ${dueDateText(lockedThrough)}. Record this money as receipts, or ask for ${monthName(from)} to be reopened.`
}

/** "Locked through 31 Oct 2026". */
export const lockedThroughText = (lockedThrough: string): string =>
  `Locked through ${dueDateText(lockedThrough)}`

/** The lock's toast: "November 2026 locked for Victoria Gardens Dev. Ltd". */
export const lockedNotice = (span: { from: string; through: string }, company: string): string =>
  `${spanLabel(span)} locked for ${company}`

/** The reopen's toast: "October and November 2026 reopened for Victoria Gardens Dev. Ltd". */
export const reopenedNotice = (span: { from: string; through: string }, company: string): string =>
  `${monthsText(span)} reopened for ${company}`

const items = (n: number) => `${n} open ${n === 1 ? 'item' : 'items'}`

/** "Say why you're locking with 2 open items." */
export const lockReasonRequiredMessage = (open: number): string =>
  `Say why you're locking with ${items(open)}.`

/** "3 items are open now, not 2. Check the list and lock again." */
/** An open item that wasn't open when the person looked, or an open amount that moved since. */
export const checklistItemsChangedMessage =
  'The open items changed since you looked. Check the list and lock again.'

export const checklistChangedMessage = (now: number, seen: number): string =>
  `${now} ${now === 1 ? 'item is' : 'items are'} open now, not ${seen}. Check the list and lock again.`

/** The catch-up still running. */
export const lockCatchingUpMessage = (company: string, firstDay: string): string =>
  `Vento Real Estate is still posting records since ${dueDateText(firstDay)} for ${company}. Lock once it's done.`

/** The catch-up stopped on a record. */
export const lockCatchUpStoppedMessage = (company: string, firstDay: string): string =>
  `Posting records since ${dueDateText(firstDay)} stopped for ${company}. Fix it in Books settings, then lock.`

/** "December 2026 hasn't ended yet. You can lock it from 1 Jan 2027." */
export const monthNotEndedMessage = (through: string): string =>
  `${monthLabel(through)} hasn't ended yet. You can lock it from ${dueDateText(addDays(through, 1))}.`

/** "Victoria Gardens Dev. Ltd's books start on 1 Dec 2026, so December 2026 is the first month to lock." */
export const beforeBooksMessage = (company: string, startOn: string): string => {
  const first = addDays(startOn, 1)
  return `${company}'s books start on ${dueDateText(first)}, so ${monthLabel(first)} is the first month to lock.`
}

/** "November 2026 is already locked for Victoria Gardens Dev. Ltd." */
export const alreadyLockedMessage = (through: string, company: string): string =>
  `${monthLabel(through)} is already locked for ${company}.`

/** "Reopening October 2026 is waiting for approval. Cancel the request to lock instead." */
export const reopenWaitingMessage = (from: string): string =>
  `Reopening ${monthLabel(from)} is waiting for approval. Cancel the request to lock instead.`

/** The lock moved while the person looked (a lock or reopen input). */
export const lockChangedMessage = (company: string): string =>
  `The lock for ${company} changed while you were here. Check it and try again.`

/** A reopen request whose lock moved before its approval (rule 5). */
export const reopenLockChangedMessage = (company: string): string =>
  `The lock for ${company} changed after this was asked. Ask again.`

/** The company itself changed (archived, out of the maker's scope) before the reopen landed. */
export const REOPEN_COMPANY_CHANGED_MESSAGE =
  'Something about this company changed after this was asked. Ask again.'

/** "October 2026 isn't locked." */
export const notLockedMessage = (from: string): string => `${monthLabel(from)} isn't locked.`

/** Locking before the books have started. */
export const lockNotStartedMessage = (company: string): string =>
  `The books for ${company} haven't started yet, so there's nothing to lock.`

/** Locking while the opening balances wait for approval. */
export const lockOpeningsSentMessage = (company: string): string =>
  `Opening balances for ${company} are waiting for approval. Lock once the books start.`

/** An archived company: its books stay readable, but nothing moves. */
export const lockArchivedMessage = (company: string): string =>
  `${company} is archived, so its months can't be locked or reopened.`

export const NOT_MONTH_END_MESSAGE = 'Pick a month-end.'
export const NOT_MONTH_START_MESSAGE = 'Pick the first day of a month.'

/** The reopen request's title: "Reopen October–November 2026 · Victoria Gardens Dev. Ltd". */
export const reopenTitle = (span: { from: string; through: string }, company: string): string =>
  `Reopen ${spanLabel(span)} · ${company}`

/** The approve button's own words: "Reopen from October 2026". */
export const reopenActionLabel = (from: string): string => `Reopen from ${monthLabel(from)}`

/** One lock in the history: "Locked 4 Nov 2026 by Aisha Bello · 2 open items". */
export const lockedByText = (atDay: string, by: string, open: number): string =>
  open > 0
    ? `Locked ${dueDateText(atDay)} by ${by} · ${items(open)}`
    : `Locked ${dueDateText(atDay)} by ${by}`
