import { type AccountClass, POSTING_ROLE_LABELS, type PostingRole } from './enums'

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
