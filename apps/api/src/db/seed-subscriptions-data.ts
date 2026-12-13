// The golden thread's sales (Sales slice 3 plan §10). Fictional people and prices; buyers come from
// seed-buyers-data.ts, units and lists from seed-sales-data.ts, plans from the starter templates.

export type SaleSeed = {
  buyer: string
  project: string
  unit: string
  plan: string
  /** A foreign-currency plan: the rate per unit of currency, CBN official, dated today. */
  fx?: { currency: 'GBP' | 'USD'; rate: string }
  discount?: { percent: string; reason: 'repeat_buyer'; why: string }
}

export const SALE_SEEDS: readonly SaleSeed[] = [
  // Offered: payments' receipt (Payments slice 2) activates it.
  { buyer: 'Adaeze Okonkwo', project: 'Victoria Gardens Phase 2', unit: 'A-14', plan: '24 months' },
  // ₦82,320,000 = £42,000.00 at ₦1,960/£.
  {
    buyer: 'Chidi Eze',
    project: 'Parkview Residences',
    unit: 'B-02',
    plan: '12 months',
    fx: { currency: 'GBP', rate: '1960' },
  },
  // 7% (₦5,040,000) is above the 5% limit: waits for Olumide, the unit held for Bola.
  {
    buyer: 'Bola Ade',
    project: 'Lekki Pearl',
    unit: 'C-11',
    plan: '12 months',
    discount: { percent: '7', reason: 'repeat_buyer', why: 'Repeat buyer' },
  },
]

/** Ifeoma's hold on Lekki Pearl C-05, ending about 31 hours after the seed runs. */
export const RESERVATION_SEED = {
  buyer: 'Ifeoma Nnaji',
  project: 'Lekki Pearl',
  unit: 'C-05',
  endsInHours: 31,
  note: 'Deciding between C-05 and C-06 with her husband',
} as const

/**
 * Letter terms for two of the golden thread's projects (slice 3 plan §10); Parkview Residences
 * has none, so Chidi's letter shows the placeholder and can't go to him until they're set.
 */
export const LETTER_TERMS_SEED: readonly { project: string; body: string }[] = [
  {
    project: 'Victoria Gardens Phase 2',
    body: [
      '1. This offer is open until the date above. It lapses if the deposit is not received by then.',
      '2. The price is fixed in the currency shown. Instalments are due on the dates in the schedule.',
      '3. The unit is allocated once 50% of the price is paid and your KYC is verified.',
      '4. These sample clauses are for your lawyers to review and replace.',
    ].join('\n'),
  },
  {
    project: 'Lekki Pearl',
    body: [
      '1. This offer is open until the date above. It lapses if the deposit is not received by then.',
      '2. Payments are made to the account shown, quoting the narration.',
      '3. These sample clauses are for your lawyers to review and replace.',
    ].join('\n'),
  },
]
