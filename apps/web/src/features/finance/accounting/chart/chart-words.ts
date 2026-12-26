import {
  type AccountRow,
  type AccountSubtype,
  joinNames,
  POSTING_ROLE_LABELS,
  type PostingRole,
} from '@vento/shared'

/*
 * Chart of accounts' words (Finance slice 2 plan §7). "Company", never "entity". Refusals are the
 * server's own words (`packages/shared/src/ledger/words.ts`); only the page's copy lives here.
 */

export const CHART_COPY = {
  title: 'Chart of accounts',
  description: 'One chart for every company · switched on per company',
  add: 'Add account',
  search: 'Search code or name',
  classLabel: 'Class',
  allClasses: 'All classes',
  ready:
    'It starts from the Vento Real Estate template for Nigerian developers. Rename or add accounts to match your books.',
  readyTitle: 'Your chart is ready',
  /** Can switch in their company, but not change the chart. */
  readOnlySwitch:
    'Only owners, admins and Finance with every company can add or rename accounts. You can switch accounts on or off in your company.',
  readOnly: 'You can see the chart. Only owners, admins and Finance can change it.',
  loadError: "The chart couldn't load. Check your connection and try again.",
  filteredEmpty: 'No accounts match these filters',
  filteredHint: 'Try another code or name, or clear the filters.',
  clearFilters: 'Clear filters',
  archivedEmpty: 'No archived accounts. Archive one from its ⋯ menu; it stays in past entries.',
  empty: 'No accounts yet.',
  bankManaged: 'Managed in Bank accounts',
  viewLedger: 'View ledger',
  addHint: "It will be on in every company. Switch it off where it isn't used.",
  rename: 'Rename',
  saveName: 'Save name',
  archive: 'Archive',
  restore: 'Restore',
} as const

/** The type column and the Type field. */
export const SUBTYPE_LABELS: Readonly<Record<AccountSubtype, string>> = {
  bank: 'Bank',
  cash: 'Cash',
  clearing: 'Clearing',
  prepayment: 'Prepayment',
  tax_receivable: 'Tax to recover',
  land_held: 'Land held',
  property_under_development: 'Property under development',
  completed_property: 'Completed property',
  fixed_asset: 'Fixed asset',
  intercompany_receivable: 'Owed by group companies',
  payable: 'Payable',
  accrual: 'Accrual',
  goods_not_billed: 'Goods not billed',
  retention: 'Retention',
  contract_liability: 'Buyer money held',
  refund_liability: 'Refunds owed',
  suspense: 'Suspense',
  tax_payable: 'Tax owed',
  payroll_payable: 'Payroll owed',
  loan: 'Loan',
  intercompany_payable: 'Owed to group companies',
  equity_capital: 'Capital',
  retained_earnings: 'Retained earnings',
  opening_equity: 'Opening balances',
  revenue: 'Revenue',
  other_income: 'Other income',
  cost_of_sales: 'Cost of sales',
  operating_expense: 'Operating cost',
  finance_cost: 'Finance cost',
  fx: 'FX gains and losses',
  rounding: 'Rounding',
  income_tax: 'Tax on profit',
}

/** "6100 Marketing". */
export const accountName = (a: Pick<AccountRow, 'code' | 'name'>) => `${a.code} ${a.name}`

const FILLER = new Set(['the', 'a', 'an', 'of', 'and', 'to', 'for', 'on', 'its', 'in', 'from'])
const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !FILLER.has(w))

/** True when the account's name already says what the role does ("Salaries and wages"). */
function nameSays(name: string, role: PostingRole): boolean {
  const named = new Set(words(name))
  return words(POSTING_ROLE_LABELS[role]).every((w) => named.has(w))
}

/**
 * "Used for refunds owed to buyers": what Vento Real Estate posts here, when the name doesn't
 * already say it (1100 "Bank: NGN accounts" says naira bank accounts; 2200 "Buyer money held" is).
 */
export function rolesLine(roles: readonly PostingRole[], name: string): string | null {
  const news = roles.filter((r) => !nameSays(name, r))
  if (news.length === 0) return null
  return `Used for ${joinNames(news.map((r) => POSTING_ROLE_LABELS[r]))}`
}

type Company = { id: string; name: string }

/** The companies in scope where the account is switched off, by name. */
export function offIn(account: Pick<AccountRow, 'off'>, companies: readonly Company[]): string[] {
  return companies.filter((c) => account.off.includes(c.id)).map((c) => c.name)
}

/**
 * The *In this company* cell. One company chosen: On or Off. All companies: "On in all 4", "Off
 * in Ikoyi Crest Ltd" (one or two off, by name), "On in 3 of 6" (the rest in a tooltip); a bank
 * account's own account is on in its company only, so it names it.
 */
export function companiesLine(
  account: Pick<AccountRow, 'off' | 'bankAccount'>,
  companies: readonly Company[],
  chosen: string | undefined,
): string {
  if (chosen) return account.off.includes(chosen) ? 'Off' : 'On'
  if (account.bankAccount) {
    const own = companies.find((c) => c.id === account.bankAccount?.entityId)
    return own ? `${own.name} only` : 'One company'
  }
  const all = companies.length
  const off = offIn(account, companies)
  const on = all - off.length
  if (all <= 1) return on === 1 ? 'On' : 'Off'
  if (on === all) return `On in all ${all}`
  if (on === 0) return `Off in all ${all}`
  if (off.length <= 2) return `Off in ${joinNames(off)}`
  return `On in ${on} of ${all}`
}

export const toastAdded = (a: Pick<AccountRow, 'code' | 'name'>) => `${accountName(a)} added`
export const toastRenamed = (a: Pick<AccountRow, 'code' | 'name'>) => `${accountName(a)} saved`
export const toastArchived = (a: Pick<AccountRow, 'code' | 'name'>) => `${accountName(a)} archived`
export const toastRestored = (a: Pick<AccountRow, 'code' | 'name'>) => `${accountName(a)} restored`
export const toastSwitched = (a: Pick<AccountRow, 'code' | 'name'>, on: boolean, company: string) =>
  `${accountName(a)} switched ${on ? 'on' : 'off'} for ${company}`

/** The chips with their counts: "Active · 64". */
export function chartChips(counts: { active: number; archived: number } | undefined) {
  const n = (v: number | undefined) => (v === undefined ? '' : ` · ${v}`)
  return [
    { value: 'active' as const, label: `Active${n(counts?.active)}` },
    { value: 'archived' as const, label: `Archived${n(counts?.archived)}` },
    { value: 'all' as const, label: 'All' },
  ]
}
