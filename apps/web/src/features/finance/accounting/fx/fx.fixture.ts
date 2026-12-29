import type { FxRateRow } from '@vento/shared'

/* Rates as the list returns them, for the FX rates tests. All figures fictional. */

export const RATE_ID = '01900000-0000-7000-8000-0000000000f1'

export function rateRow(over: Partial<FxRateRow> = {}): FxRateRow {
  return {
    id: RATE_ID,
    currency: 'GBP',
    date: '2026-12-24',
    rate: '1975.000000',
    source: 'cbn_official',
    note: null,
    enteredBy: 'Tunde Ola',
    enteredAt: '2026-12-24T09:15:00+01:00',
    version: 1,
    used: false,
    usedBy: null,
    usedCount: 0,
    withdrawn: null,
    ...over,
  }
}

export const usedRow = (over: Partial<FxRateRow> = {}) =>
  rateRow({ used: true, usedBy: 'RCT-0031', usedCount: 3, ...over })

export const withdrawnRow = () =>
  usedRow({
    withdrawn: {
      at: '2027-01-02T10:00:00+01:00',
      by: 'Tunde Ola',
      reason: 'Typed 1,975 for 1,957',
    },
  })
