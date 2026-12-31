import type { BooksStatus, EntryDetail, EntryLine, JournalList, JournalRow } from '@vento/shared'
import { VICTORIA } from '../chart/chart.fixture'

/* Victoria Gardens Dev. Ltd's December journals, for the web tests (plan §1's RCT-0031). */

const id = (n: number) => `0190b000-0000-7000-8000-${String(n).padStart(12, '0')}`

export const ENTRY_ID = id(214)
export const RECEIPT_ID = id(31)

export const status = (patch: Partial<BooksStatus> = {}): BooksStatus => ({
  entityId: VICTORIA,
  companyName: 'Victoria Gardens Dev. Ltd',
  state: 'ready',
  ledgerStartOn: '2026-11-30',
  catchUp: { total: 214, done: 214, through: '2026-12-24', finished: true, stopped: null },
  lockedThrough: null,
  ...patch,
})

export const row = (patch: Partial<JournalRow> = {}): JournalRow => ({
  id: ENTRY_ID,
  number: 'JE-0214',
  entryDate: '2026-12-12',
  postedAt: '2026-12-12T09:41:00.000Z',
  description: 'Receipt RCT-0031 · Adaeze Okonkwo',
  source: {
    type: 'receipt',
    event: 'recorded',
    label: 'Receipt RCT-0031',
    target: { kind: 'receipt', receiptId: RECEIPT_ID },
  },
  totalNgn: '29750000.00',
  foreign: [],
  debit: { code: '1100-01', name: 'Wema Bank ··6789', more: 0 },
  credit: { code: '2200', name: 'Buyer money held', more: 1 },
  reversedBy: null,
  reverses: null,
  ...patch,
})

export const list = (
  items: JournalRow[] = [row()],
  patch: Partial<JournalList> = {},
): JournalList => ({
  items,
  page: 1,
  pageSize: 50,
  total: items.length,
  books: status(),
  counts: {
    all: items.length,
    receipts: items.length,
    refunds: 0,
    goods: 0,
    openings: 0,
    manual: 0,
  },
  notAReference: false,
  ...patch,
})

export const entry = (patch: Partial<EntryDetail> = {}): EntryDetail => ({
  ...row(),
  entityId: VICTORIA,
  companyName: 'Victoria Gardens Dev. Ltd',
  postedBy: 'Aisha Bello',
  lineCount: 3,
  approvedBy: null,
  draftedBy: null,
  reversal: null,
  reason: null,
  covered: null,
  postedWithReversal: null,
  postedEarlyFor: null,
  paystackReversal: null,
  totals: { debits: '29750000.00', credits: '29750000.00' },
  ...patch,
})

export const line = (patch: Partial<EntryLine> = {}): EntryLine => ({
  position: 1,
  account: { id: id(1101), code: '1100-01', name: 'Wema Bank ··6789' },
  debit: '29750000.00',
  credit: '0.00',
  currency: 'NGN',
  currencyAmount: '29750000.00',
  fx: null,
  project: null,
  phase: null,
  sale: null,
  contact: null,
  otherCompany: null,
  bankAccount: 'Wema Bank ··6789',
  memo: null,
  ...patch,
})

export const OTHER_ID = id(230)
