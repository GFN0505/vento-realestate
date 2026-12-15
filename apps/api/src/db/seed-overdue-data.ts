// The golden thread's overdue chase (Sales slice 7 plan §7 *Seed*): Tunde Bakare, Lekki Pearl
// C-09, is 61–90 days behind (seed-receipts.ts). Grace called him and he promised to pay today,
// so Home reads "Tunde Bakare promised to pay today". Fictional, as every seeded person.

export const TUNDE_CALL = {
  buyer: 'Tunde Bakare',
  unit: 'C-09',
  outcome: 'promised_to_pay',
  note: 'Says the transfer for the three missed instalments goes out today.',
} as const

/** What seed-receipts.ts leaves overdue on C-09 (instalments 6–8). */
export const TUNDE_OVERDUE = '12600000.00'
