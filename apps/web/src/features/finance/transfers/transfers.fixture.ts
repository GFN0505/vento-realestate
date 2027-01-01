import type { TransferNoticeItem, TransferNoticeList, TransferNoticeRow } from '@vento/shared'

export const VG = '0190c0de-0000-7000-8000-0000000000d1'
export const SUB = '0190c0de-0000-7000-8000-0000000000a1'

const id = (n: number) => `0190c0de-0000-7000-8000-${String(n).padStart(12, '0')}`

/** Adaeze's "I've sent it" for ₦2,479,167.00 on 30 Dec 2026, waiting. */
export function noticeRow(n = 1, over: Partial<TransferNoticeRow> = {}): TransferNoticeRow {
  return {
    id: id(n),
    company: { id: VG, name: 'Victoria Gardens Dev. Ltd' },
    subscription: {
      id: SUB,
      number: 'SUB-0142',
      unitNumber: 'A-14',
      projectName: 'Victoria Gardens Phase 2',
      buyerName: 'Adaeze Okonkwo',
    },
    amount: '2479167.00',
    currency: 'NGN',
    sentOn: '2026-12-30',
    bankReference: 'FT26364ABC',
    status: 'waiting',
    createdAt: '2026-12-30T10:15:00.000Z',
    stale: false,
    receipt: null,
    reason: null,
    note: null,
    shownChanged: false,
    hasFile: false,
    closedBy: null,
    closedAt: null,
    ...over,
  }
}

export function noticeItem(over: Partial<TransferNoticeItem> = {}): TransferNoticeItem {
  return {
    ...noticeRow(1),
    shown: {
      currency: 'NGN',
      accounts: [
        {
          bankName: 'Wema Bank',
          accountName: 'Victoria Gardens Dev. Ltd',
          accountNumber: '0123456789',
        },
      ],
      firstShownAt: '2026-12-29T09:00:00.000Z',
    },
    ...over,
  }
}

export const listOf = (items: TransferNoticeRow[], total = items.length): TransferNoticeList => ({
  items,
  page: 1,
  pageSize: 25,
  total,
})
