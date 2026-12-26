import type { AccountClass, TrialBalance, TrialBalanceAccount } from '@vento/shared'
import { status } from '../journals/journals.fixture'

/* Victoria Gardens Dev. Ltd's trial balance as at 25 Dec 2026, for the web tests. */

const id = (n: number) => `0190d000-0000-7000-8000-${String(n).padStart(12, '0')}`

export const BANK = id(1100)
export const WEMA = id(110001)
export const HELD = id(2200)
export const RETAINED = id(3100)
export const EQUITY = id(3200)

type Row = { id: string; code: string; name: string; cls: AccountClass; parentId?: string }

export const tbRow = (
  { id: accountId, code, name, cls, parentId }: Row,
  patch: Partial<TrialBalanceAccount> = {},
): TrialBalanceAccount => ({
  account: {
    id: accountId,
    code,
    name,
    class: cls,
    parentId: parentId ?? null,
    isControl: false,
    openingEquity: accountId === EQUITY,
  },
  opening: '0.00',
  debits: '0.00',
  credits: '0.00',
  closing: '0.00',
  earlierYears: null,
  currencyClosing: null,
  ...patch,
})

export const tb = (patch: Partial<TrialBalance> = {}): TrialBalance => {
  const items = [
    tbRow({ id: BANK, code: '1100', name: 'Bank', cls: 'asset' }),
    tbRow(
      { id: WEMA, code: '1100-01', name: 'Wema Bank ··6789', cls: 'asset', parentId: BANK },
      { opening: '150000000.00', debits: '29750000.00', closing: '179750000.00' },
    ),
    tbRow(
      { id: HELD, code: '2200', name: 'Buyer money held', cls: 'liability' },
      { credits: '29750000.00', closing: '-29750000.00' },
    ),
    tbRow(
      { id: RETAINED, code: '3100', name: 'Retained earnings', cls: 'equity' },
      { opening: '-150000000.00', closing: '-150000000.00', earlierYears: '-1200000.00' },
    ),
    tbRow(
      { id: EQUITY, code: '3200', name: 'Opening balance equity', cls: 'equity' },
      { closing: '-50000.00' },
    ),
  ]
  return {
    items,
    page: 1,
    pageSize: 500,
    total: items.length,
    companyName: 'Victoria Gardens Dev. Ltd',
    asAt: '2026-12-25',
    from: '2026-12-01',
    yearStart: '2026-01-01',
    totals: {
      openingDr: '150000000.00',
      openingCr: '150000000.00',
      debits: '29750000.00',
      credits: '29750000.00',
      closingDr: '179750000.00',
      closingCr: '179750000.00',
    },
    balanced: true,
    books: status(),
    ...patch,
  }
}
