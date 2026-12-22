import type { FinishState, UnitKind } from '@vento/shared'

// The golden thread's units and prices (Sales plan §9). Prices are in naira; dates are days from
// the seed day (question 11): the services refuse past dates, and fixed dates would rot.

export type SalesTypeSeed = {
  key: string
  name: string
  kind: UnitKind
  bedrooms: number | null
  sizeSqm: string
  /** What the buyer gets (the price sheet prints it under the price). */
  finishState?: FinishState
}

export type SalesListSeed = {
  name: string
  inDays: number
  /** Type key → price. */
  prices: Record<string, string>
  /** Unit number → its own price (a corner premium). */
  unitPrices?: Record<string, string>
  /** Legal fee 5% with the deposit. */
  legalFee?: boolean
  /** Sent and left waiting for Aisha, instead of approved. */
  waits?: boolean
}

export type SalesProjectSeed = {
  project: string
  types: SalesTypeSeed[]
  rows: { block: string; from: string; to: string; type: string }[]
  lists: SalesListSeed[]
}

const LEGAL = true

export const SALES_SEEDS: readonly SalesProjectSeed[] = [
  {
    project: 'Victoria Gardens Phase 2',
    types: [
      {
        key: 't3',
        name: '3-bed terrace',
        kind: 'house',
        bedrooms: 3,
        sizeSqm: '180',
        finishState: 'semi_finished',
      },
      {
        key: 't4',
        name: '4-bed terrace',
        kind: 'house',
        bedrooms: 4,
        sizeSqm: '220',
        finishState: 'finished',
      },
    ],
    rows: [
      { block: 'Block A', from: 'A-01', to: 'A-20', type: 't3' },
      { block: 'Block B', from: 'B-01', to: 'B-20', type: 't3' },
      { block: 'Block C', from: 'C-01', to: 'C-20', type: 't4' },
    ],
    lists: [
      {
        name: 'Phase 2 prices',
        inDays: 0,
        prices: { t3: '85000000', t4: '98000000' },
        unitPrices: { 'A-01': '90000000' },
        legalFee: LEGAL,
      },
      // Schedule next phase: +8%, rounded to ₦1,000,000 (raiseBy).
      {
        name: 'Phase 3 prices',
        inDays: 56,
        prices: { t3: '92000000', t4: '106000000' },
        unitPrices: { 'A-01': '97000000' },
        legalFee: LEGAL,
        waits: true,
      },
    ],
  },
  {
    project: 'Parkview Residences',
    types: [
      {
        key: 'f3',
        name: '3-bed flat',
        kind: 'flat',
        bedrooms: 3,
        sizeSqm: '142',
        finishState: 'finished',
      },
    ],
    rows: [{ block: 'Block B', from: 'B-01', to: 'B-12', type: 'f3' }],
    lists: [{ name: 'Parkview prices', inDays: 0, prices: { f3: '82320000' } }],
  },
  {
    // P-0012's caveat was cleared (seed-land-encumbrances.ts), so these sell.
    project: 'Lekki Pearl',
    types: [
      {
        key: 's3',
        name: '3-bed semi-detached',
        kind: 'house',
        bedrooms: 3,
        sizeSqm: '240',
        finishState: 'carcass',
      },
    ],
    rows: [{ block: 'Block C', from: 'C-01', to: 'C-12', type: 's3' }],
    lists: [{ name: 'Lekki Pearl prices', inDays: 0, prices: { s3: '72000000' } }],
  },
  {
    // On P-0018, under an active caveat: every tile reads "Blocked · caveat".
    project: 'Abuja Heights',
    types: [{ key: 'p', name: 'Plot', kind: 'plot', bedrooms: null, sizeSqm: '600' }],
    rows: [{ block: 'Block A', from: 'AH-01', to: 'AH-24', type: 'p' }],
    lists: [{ name: 'Abuja Heights prices', inDays: 0, prices: { p: '25000000' } }],
  },
]
