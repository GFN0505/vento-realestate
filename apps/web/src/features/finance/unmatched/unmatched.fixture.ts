import type { UnmatchedItem, UnmatchedList, UnmatchedRow } from '@vento/shared'

/* Fictional Unmatched money in rows (golden thread: Victoria Gardens Dev. Ltd). */

export const VG = '0190a0c0-0000-7000-8000-000000000101'
export const SALE_98 = '0190a0c0-0000-7000-8000-000000000301'
export const BUYER = '0190a0c0-0000-7000-8000-000000000401'

export function rowFixture(n: number, patch: Partial<UnmatchedRow> = {}): UnmatchedRow {
  return {
    id: `0190a0c0-0000-7000-8000-00000000020${n}`,
    company: { id: VG, name: 'Victoria Gardens Dev. Ltd' },
    receivedOn: '2026-12-12',
    amount: '2479167.00',
    currency: 'NGN',
    reason: 'unknown_account',
    reasonWords: "Paid into an account that isn't a buyer's",
    payer: 'KELECHI OBI',
    channel: 'dedicated_nuban',
    reference: `T7c1kq9vX2mp${n}`,
    buyer: null,
    sale: null,
    status: 'open',
    left: null,
    resolved: null,
    closed: null,
    ...patch,
  }
}

export const closedRow = (n: number) =>
  rowFixture(n, {
    reason: 'sale_closed',
    reasonWords: 'SUB-0098 was cancelled',
    payer: 'FEMI ADEBAYO',
    buyer: { id: BUYER, name: 'Femi Adebayo' },
    sale: { id: SALE_98, number: 'SUB-0098' },
  })

export function listFixture(items: UnmatchedRow[], patch: Partial<UnmatchedList> = {}) {
  return { items, page: 1, pageSize: 25, total: items.length, naira: '3100000.00', ...patch }
}

export function itemFixture(row: UnmatchedRow, patch: Partial<UnmatchedItem> = {}): UnmatchedItem {
  return {
    ...row,
    paidAt: '2026-12-12T13:32:00.000Z',
    narration: 'TRF FRM K OBI/VG C11',
    whatToDo:
      "Paystack received this into an account that isn't one of your buyers' own accounts. Matching it to a buyer comes with the next Finance update; until then it's held in suspense.",
    posted: null,
    ...patch,
  }
}
