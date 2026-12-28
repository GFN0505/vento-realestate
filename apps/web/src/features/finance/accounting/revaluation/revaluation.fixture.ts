import type {
  RateRef,
  RevaluationCompany,
  RevaluationPreview,
  RevaluationUnit,
  RunSummary,
} from '@vento/shared'

/* Revaluation as the API returns it, for the page's tests. All figures fictional. */

export const COMPANY_ID = '01900000-0000-7000-8000-0000000000c1'
export const RATE_30_OCT = '01900000-0000-7000-8000-0000000000a1'
export const RATE_29_OCT = '01900000-0000-7000-8000-0000000000a2'

export const rate30: RateRef = {
  id: RATE_30_OCT,
  rate: '1975.000000',
  source: 'cbn_official',
  date: '2026-10-30',
  label: 'CBN · Fri 30 Oct 2026',
}
export const rate29: RateRef = {
  id: RATE_29_OCT,
  rate: '1970.500000',
  source: 'bank',
  date: '2026-10-29',
  label: 'Bank · Thu 29 Oct 2026',
}

export function unit(over: Partial<RevaluationUnit> = {}): RevaluationUnit {
  return {
    key: 'bank:GBP',
    accountId: '01900000-0000-7000-8000-0000000000b1',
    accountLabel: '1150-02 Bank: Access GBP ··7890',
    currency: 'GBP',
    sale: null,
    balance: '12600.00',
    carryingNgn: '24696000.00',
    rate: rate30,
    newNgn: '24885000.00',
    difference: '189000.00',
    settled: false,
    ...over,
  }
}

export const refundUnit = unit({
  key: 'refund:GBP:SUB-0007',
  accountId: '01900000-0000-7000-8000-0000000000b2',
  accountLabel: 'SUB-0007 · Refunds payable',
  sale: 'SUB-0007',
  balance: '-9000.00',
  carryingNgn: '-17640000.00',
  newNgn: '-17775000.00',
  difference: '-135000.00',
})

export function run(over: Partial<RunSummary> = {}): RunSummary {
  return {
    id: '01900000-0000-7000-8000-0000000000d1',
    kind: 'month_end',
    on: '2026-10-31',
    entryId: '01900000-0000-7000-8000-0000000000e1',
    number: 'JE-0231',
    postedAt: '2026-12-28T09:42:00+00:00',
    by: 'Tunde Ola',
    changed: 2,
    net: '54000.00',
    rates: [{ ...rate30, currency: 'GBP' }],
    ...over,
  }
}

export function preview(over: Partial<RevaluationPreview> = {}): RevaluationPreview {
  return {
    entityId: COMPANY_ID,
    companyName: 'Parkview Residences SPV Ltd',
    on: '2026-10-31',
    kind: 'month_end',
    label: '31 Oct 2026',
    rates: [
      {
        currency: 'GBP',
        chosen: rate30,
        options: [rate30, rate29],
        missing: false,
        usedByLastRun: false,
      },
    ],
    units: [unit(), refundUnit],
    changed: 2,
    totals: [{ currency: 'GBP', net: '54000.00' }],
    net: '54000.00',
    offsetAccount: '7110 FX gains and losses: unrealised',
    blocked: null,
    message: null,
    digest: '2:abc',
    runs: [],
    neverRevalued: ['Buyer money held', 'Buyer charges held'],
    ...over,
  }
}

export function company(over: Partial<RevaluationCompany> = {}): RevaluationCompany {
  return {
    entityId: COMPANY_ID,
    companyName: 'Parkview Residences SPV Ltd',
    state: 'ready',
    startOn: '2026-09-30',
    lockedThrough: null,
    dates: [
      { on: '2026-11-30', kind: 'month_end', label: '30 Nov 2026', lastRun: null },
      { on: '2026-10-31', kind: 'month_end', label: '31 Oct 2026', lastRun: null },
    ],
    history: [],
    canRun: true,
    ...over,
  }
}
