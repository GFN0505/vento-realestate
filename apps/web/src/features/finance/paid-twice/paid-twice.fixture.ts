import type { PaidTwiceList, PaidTwiceRow } from '@vento/shared'

const id = (n: number) => `0190c0de-0000-7000-8000-${String(n).padStart(12, '0')}`

/** Adaeze's ₦2,479,167.00 by bank transfer, and again through Paystack. */
export const paidTwiceRow: PaidTwiceRow = {
  id: id(1),
  company: { id: id(2), name: 'Victoria Gardens Dev. Ltd' },
  subscription: {
    id: id(3),
    number: 'SUB-0142',
    unitNumber: 'A-14',
    projectName: 'Victoria Gardens Phase 2',
    buyerName: 'Adaeze Okonkwo',
  },
  amount: '2479167.00',
  currency: 'NGN',
  first: { id: id(4), number: 'RCT-0207', receivedOn: '2026-12-30', throughPaystack: false },
  second: { id: id(5), number: 'RCT-0210', receivedOn: '2027-01-01', throughPaystack: true },
  notice: null,
  status: 'open',
  outcome: null,
  note: null,
  checkedBy: null,
  checkedAt: null,
  createdAt: '2027-01-01T10:00:00.000Z',
}

export const checksOf = (items: PaidTwiceRow[], total = items.length): PaidTwiceList => ({
  items,
  page: 1,
  pageSize: 10,
  total,
})
