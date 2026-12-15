import type { ReceiptSeed } from './seed-receipts-data'

// The golden thread's allocations (Sales slice 6 plan §7 *Seed*): Adaeze reaches 52% and is
// ready; Chidi reaches 65% cleared and holds AL-0001. Kelechi (held cash) and Tunde Bakare
// (overdue) are left as seed-receipts.ts makes them, so they show their reasons.

/** Adaeze: ₦29,750,000 + ₦16,700,000 = ₦46,450,000 of ₦89,250,000 (with the 5% legal fee) = 52%. */
export const ADAEZE_RECEIPT: ReceiptSeed = {
  buyer: 'Adaeze Okonkwo',
  unit: 'A-14',
  amount: '16700000.00',
  method: 'bank_transfer',
  account: '0123456789',
  reference: 'FT26349ADZ02',
}

/** Chidi's B-02 (GBP): his second transfer is worked out so cleared % paid is exactly this. */
export const CHIDI_TARGET_PERCENT = 65

export const CHIDI_RECEIPT = {
  buyer: 'Chidi Eze',
  unit: 'B-02',
  method: 'foreign_transfer',
  account: '1234567890',
  reference: 'SWIFT-CE-02',
  fx: { rate: '1960' },
} as const satisfies Omit<ReceiptSeed, 'amount'>

/**
 * Parkview Residences' letter terms. An allocation letter goes to the buyer, so allocation needs
 * the project's own terms (question 4); Chidi's letter of offer keeps its placeholder snapshot.
 */
export const PARKVIEW_TERMS = {
  project: 'Parkview Residences',
  body: [
    '1. This letter confirms the unit allocated to the buyer under the contract of sale.',
    '2. Payments continue on the agreed schedule; the balance is due before handover.',
    '3. Title passes by deed of assignment after full payment.',
  ].join('\n'),
} as const
