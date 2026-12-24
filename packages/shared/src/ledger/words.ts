import {
  type AccountClass,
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
