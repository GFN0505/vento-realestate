import type { AccountLedger, AccountLine } from '@vento/shared'
import { status } from '../journals/journals.fixture'
import type { LedgerAccountOption } from './ledger-accounts'

/* Wema Bank ··6789's December lines in Victoria Gardens Dev. Ltd, for the web tests. */

const id = (n: number) => `0190c000-0000-7000-8000-${String(n).padStart(12, '0')}`

export const WEMA_ID = id(1)
export const SALES_ID = id(2)
export const RETAINED_ID = id(3)
export const EQUITY_ID = id(4)

export const option = (patch: Partial<LedgerAccountOption> = {}): LedgerAccountOption => ({
  id: WEMA_ID,
  code: '1100-01',
  name: 'Wema Bank ··6789',
  class: 'asset',
  archived: false,
  bankAccount: {
    id: id(90),
    entityId: status().entityId,
    label: 'Wema Bank ··6789',
    gateway: false,
  },
  roles: [],
  currency: 'NGN',
  off: false,
  ...patch,
})

export const line = (n: number, patch: Partial<AccountLine> = {}): AccountLine => ({
  lineId: id(1000 + n),
  entryId: id(2000 + n),
  number: `JE-${String(200 + n).padStart(4, '0')}`,
  entryDate: '2026-12-12',
  description: `Receipt RCT-00${30 + n} · Adaeze Okonkwo`,
  source: { type: 'receipt', event: 'recorded', label: `Receipt RCT-00${30 + n}`, target: null },
  debit: '1000.00',
  credit: '0.00',
  currency: 'NGN',
  currencyAmount: '1000.00',
  fx: null,
  sale: { id: id(3000 + n), ref: 'SUB-0142', buyer: 'Adaeze Okonkwo', removed: false },
  project: { id: id(4000), name: 'Lekki Pearl' },
  memo: null,
  balance: { ngn: `${150000 + n * 1000}.00`, currency: null },
  ...patch,
})

export const ledger = (
  items: AccountLine[] = [line(1), line(2)],
  patch: Partial<AccountLedger> = {},
): AccountLedger => ({
  items,
  page: 1,
  pageSize: 50,
  total: items.length,
  account: {
    id: WEMA_ID,
    code: '1100-01',
    name: 'Wema Bank ··6789',
    class: 'asset',
    currency: null,
    on: true,
  },
  from: '2026-12-01',
  to: '2026-12-25',
  opening: { ngn: '150000.00', currency: null },
  closing: { ngn: '152000.00', currency: null },
  broughtForward: null,
  debits: '2000.00',
  credits: '0.00',
  books: status(),
  ...patch,
})
