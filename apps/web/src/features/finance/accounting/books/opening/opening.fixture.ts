import type { BooksRow, OpeningLine, OpeningRound } from '@vento/shared'
import { VICTORIA } from '../../chart/chart.fixture'

export { PARKVIEW, VICTORIA } from '../../chart/chart.fixture'

/* Victoria Gardens Dev. Ltd's books at 30 Nov 2026, for the web tests. */

export const ROUND = '0190a000-0000-7000-8000-000000000001'

export const books = (patch: Partial<BooksRow> = {}): BooksRow => ({
  entityId: VICTORIA,
  companyName: 'Victoria Gardens Dev. Ltd',
  state: 'not_started',
  ledgerStartOn: '2026-11-30',
  suggestedStartOn: '2026-11-30',
  firstReceiptOn: '2026-12-03',
  firstReceiptNumber: 'RCT-0001',
  whtSmallCompany: false,
  vatOnCosts: 'add_to_cost',
  startedAt: null,
  lockedThrough: null,
  catchUp: null,
  version: 2,
  ...patch,
})

export const prepayment: OpeningLine = {
  id: '0190a000-0000-7000-8000-0000000000c1',
  position: 1,
  accountId: '0190a000-0000-7000-8000-000000001240',
  code: '1240',
  accountName: 'Prepayments',
  side: 'debit',
  currency: 'NGN',
  amount: '2000000.00',
  fx: null,
  ngn: '2000000.00',
  projectId: null,
  counterpartyEntityId: null,
  memo: 'Insurance paid for 2027',
  fileRow: null,
}

export const round = (patch: Partial<OpeningRound> = {}): OpeningRound => ({
  id: ROUND,
  entityId: VICTORIA,
  round: 1,
  status: 'draft',
  version: 3,
  startOn: '2026-11-30',
  typed: [prepayment],
  workedOut: [
    {
      kind: 'buyer_money_held',
      code: '2200',
      accountName: 'Buyer money held',
      count: 214,
      ngn: '5500000.00',
      foreign: [{ currency: 'GBP', amount: '12600.00' }],
    },
  ],
  totals: { debits: '2000000.00', credits: '5500000.00', difference: '3500000.00' },
  balanced: false,
  sent: null,
  cameBack: null,
  posted: null,
  canAdjust: false,
  lateOpenings: [],
  ratesNotAtStart: [],
  ...patch,
})
