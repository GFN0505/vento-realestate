import type { AccountRow, ChartList } from '@vento/shared'

/* Chart of accounts test rows: the template's shape for a few golden-thread accounts. */

export const VICTORIA = '01900000-0000-7000-8000-0000000000e1'
export const PARKVIEW = '01900000-0000-7000-8000-0000000000e2'

export const COMPANIES = [
  { id: VICTORIA, name: 'Victoria Gardens Dev. Ltd' },
  { id: PARKVIEW, name: 'Parkview Residences SPV Ltd' },
]

const id = (n: number) => `01900000-0000-7000-8000-0000000001${String(n).padStart(2, '0')}`

export function account(n: number, patch: Partial<AccountRow> = {}): AccountRow {
  return {
    id: id(n),
    code: '6100',
    name: 'Marketing',
    class: 'expense',
    subtype: 'operating_expense',
    parentId: null,
    isControl: false,
    underControl: false,
    requiredDimensions: [],
    revalues: false,
    currency: null,
    bankAccount: null,
    roles: [],
    off: [],
    archived: false,
    hasLines: false,
    version: 1,
    ...patch,
  }
}

export const MARKETING = account(1)
export const HELD = account(2, {
  code: '2200',
  name: 'Buyer money held',
  class: 'liability',
  subtype: 'contract_liability',
  isControl: true,
  roles: ['contract_liability'],
})
export const BANK_NGN = account(3, {
  code: '1100',
  name: 'Bank: NGN accounts',
  class: 'asset',
  subtype: 'bank',
  roles: ['bank_ngn'],
})
export const WEMA = account(4, {
  code: '1100-01',
  name: 'Wema Bank ··6789',
  class: 'asset',
  subtype: 'bank',
  parentId: BANK_NGN.id,
  requiredDimensions: ['bank_account'],
  bankAccount: { id: id(90), entityId: VICTORIA, label: 'Wema Bank ··6789', gateway: false },
})

export function chartList(items: AccountRow[], patch: Partial<ChartList> = {}): ChartList {
  return {
    items,
    page: 1,
    pageSize: 100,
    total: items.length,
    templateVersion: 1,
    setUpNow: false,
    counts: { active: items.filter((a) => !a.archived).length, archived: 0 },
    ...patch,
  }
}
