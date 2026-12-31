import { RECEIPT_SNAPSHOT_VERSION, type ReceiptSnapshot } from '@/modules/payments/receipt-snapshot'

/** A Paystack receipt's frozen snapshot (all figures fictional), for the PDF and email tests. */
export const PAYSTACK_RECEIPT: ReceiptSnapshot = {
  version: RECEIPT_SNAPSHOT_VERSION,
  number: 'RCT-0212',
  subscriptionNumber: 'SUB-0142',
  receivedOn: '2026-12-05',
  recordedOn: '2026-12-05',
  recordedByName: 'Paystack',
  amount: '2479167.00',
  currency: 'NGN',
  amountNgn: '2479167.00',
  fx: null,
  method: 'bank_transfer',
  account: { bankName: 'Paystack · Victoria Gardens Dev. Ltd', accountTail: '' },
  bankReference: null,
  paidThroughPaystackOn: '2026-12-05',
  brand: {
    primary: '#0F3D3E',
    onPrimary: '#FFFFFF',
    accent: '#C8A24A',
    logoFileId: null,
    tagline: null,
    contact: { phone: '0803 000 4101', email: 'finance@vgdev.ng', address: null, website: null },
  },
  company: {
    name: 'Victoria Gardens Dev. Ltd',
    rcNumber: 'RC 1789234',
    tin: null,
    organizationName: 'Vento Homes',
  },
  buyer: { name: 'Adaeze Okonkwo' },
  unit: { number: 'C-09' },
  project: { name: 'Victoria Gardens Phase 2' },
  lines: [{ label: 'Instalment 4', amount: '2479167.00', leftAfter: '0.00' }],
  credit: '0.00',
  after: {
    contractTotal: '29750000.00',
    received: '9916668.00',
    balance: '19833332.00',
    nextDue: { dueOn: '2027-01-05', amount: '2479167.00' },
  },
}

/** The same receipt dated after a locked November: paid 28 Nov, received 1 Dec. */
export const LATE_PAYSTACK_RECEIPT: ReceiptSnapshot = {
  ...PAYSTACK_RECEIPT,
  receivedOn: '2026-12-01',
  paidThroughPaystackOn: '2026-11-28',
}
