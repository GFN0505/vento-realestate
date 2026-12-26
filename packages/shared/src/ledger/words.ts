import {
  type AccountClass,
  type LedgerDimension,
  POSTING_ROLE_LABELS,
  type PostingRole,
  type WorkedOutKind,
} from './enums'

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

/** "1460 Phase costs needs a phase, which opening balances can't carry." */
export const dimensionNotCarriedMessage = (account: string, dimension: LedgerDimension): string =>
  `${account} needs a ${DIMENSION_WORDS[dimension]}, which opening balances can't carry.`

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
} as const

// Source labels (plan §5 "Sources"). Each names the record by its reference; a reversal names the
// same record (its description and Reversal badge already say what happened to it).

export const receiptSourceLabel = (ref: string): string => `Receipt ${ref}`

export const refundDueSourceLabel = (saleRef: string): string => `Refund due · ${saleRef}`

export const refundPaidSourceLabel = (saleRef: string): string => `Refund paid · ${saleRef}`

export const grnSourceLabel = (ref: string): string => `Goods received ${ref}`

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

/** "Narrow the dates to export. This period has 64,210 lines." */
export const tooManyLinesToExportMessage = (countText: string): string =>
  `Narrow the dates to export. This period has ${countText} lines.`

/** Bank accounts, before the company's books start. */
export const BALANCES_ONCE_STARTED = 'Balances show once the books start'
