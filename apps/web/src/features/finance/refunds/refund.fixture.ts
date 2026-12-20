import type { RefundPayment, RefundSummary } from '@vento/shared'

/* Femi Adebayo's refund on Lekki Pearl C-12, as the golden thread seeds it. */

export const SUB_ID = '01900000-0000-7000-8000-000000000001'

export const zenithPayment: RefundPayment = {
  id: '01900000-0000-7000-8000-000000000003',
  paidOn: '2026-11-25',
  amount: '10000000.00',
  currency: 'NGN',
  amountNgn: '10000000.00',
  fx: null,
  fxRateOff: false,
  account: {
    id: '01900000-0000-7000-8000-000000000004',
    bankName: 'Zenith Bank',
    accountTail: '··1234',
  },
  bankReference: 'TRF-0091',
  note: null,
  recordedByName: 'Aisha Bello',
  recordedAt: '2026-11-25T10:00:00.000Z',
}

export const femiRefund: RefundSummary = {
  id: '01900000-0000-7000-8000-000000000002',
  subscriptionId: SUB_ID,
  currency: 'NGN',
  received: '28000000.00',
  termsPercent: '15.00',
  clause: '9.2',
  kept: '4200000.00',
  due: '23800000.00',
  changeReason: null,
  refunded: '10000000.00',
  outstanding: '13800000.00',
  status: 'part_paid',
  recordedOn: '2026-11-20',
  payments: [zenithPayment],
  can: { recordPayment: true },
}
