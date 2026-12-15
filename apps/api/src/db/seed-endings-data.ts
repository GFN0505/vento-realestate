import type { SaleSeed } from './seed-subscriptions-data'

// The golden thread's endings (Sales slice 7 plan §7). Fictional people, accounts and references.

/** Lekki Pearl's refund terms (payments spec): 10% kept on a cancellation, 15% on a default. */
export const LEKKI_REFUND_TERMS = {
  project: 'Lekki Pearl',
  onCancel: { percent: '10.00', clause: '9.1' },
  onDefault: { percent: '15.00', clause: '9.2' },
} as const

/**
 * Femi Adebayo's sale: made 150 days ago, deposit then part of the instalments paid, defaulted 30
 * days ago through Grace's request and Aisha's and Olumide's approvals. 15% of ₦28m is kept, so
 * ₦23,800,000.00 is due back; Aisha paid ₦10,000,000.00 of it today from Zenith (a refund
 * payment can't be dated before the day the ending was recorded, 0085).
 */
export const FEMI_ENDING = {
  sale: { buyer: 'Femi Adebayo', project: 'Lekki Pearl', unit: 'C-12', plan: '12 months' },
  madeDaysAgo: 150,
  receipts: [
    { amount: '21600000.00', daysAgo: 150, reference: 'FT-FA-DEP' },
    { amount: '6400000.00', daysAgo: 90, reference: 'FT-FA-01' },
  ],
  account: '1012345678',
  endedDaysAgo: 30,
  note: 'Four instalments missed; calls and reminders went unanswered',
  refundPayment: {
    amount: '10000000.00',
    daysAgo: 0,
    reference: 'TRF-FA-REFUND-1',
    // Fixed, so a re-seed repeats the same payment instead of adding one.
    requestKey: '6f1c2d3e-4a5b-4c6d-8e7f-90a1b2c3d4e5',
  },
  received: '28000000.00',
  kept: '4200000.00',
  due: '23800000.00',
  left: '13800000.00',
} as const satisfies { sale: SaleSeed } & Record<string, unknown>

/** Yusuf Bello's offer, made yesterday with nothing received: the e2e cancels it at once. */
export const YUSUF_OFFER: SaleSeed = {
  buyer: 'Yusuf Bello',
  project: 'Victoria Gardens Phase 2',
  unit: 'B-07',
  plan: '12 months',
}
