import type { BoqItemRow, BoqSummary } from '@vento/shared'

/** Victoria Gardens Phase 2's BoQ as the seed writes it, for unit tests. */

export const costId = (n: number) => `0193a000-0000-7000-8000-${String(n).padStart(12, '0')}`

export function boqItem(overrides: Partial<BoqItemRow> = {}): BoqItemRow {
  return {
    id: costId(500),
    phaseId: costId(103),
    itemRef: '3.1.2',
    section: 'Bill No. 3: Frame',
    description: 'Cement 42.5R for columns and beams',
    specification: 'Dangote 42.5R, 50 kg',
    unit: 'bag',
    quantity: '18400.000',
    rate: '8600.00',
    amount: '158240000.00',
    material: {
      id: costId(600),
      name: 'Cement 42.5R',
      latest: { rate: '9800.00', rateOn: '2026-11-25' },
      changePercent: '14.0',
    },
    area: null,
    importJobId: null,
    version: 2,
    ...overrides,
  }
}

export function boqSummary(overrides: Partial<BoqSummary> = {}): BoqSummary {
  return {
    total: '3100000000.00',
    originalTotal: '3050000000.00',
    baselinedAt: '2026-10-01T09:00:00.000Z',
    atTodayRates: '38400000.00',
    phases: [
      {
        phaseId: costId(101),
        phase: 'site_prep',
        budget: '155000000.00',
        originalBudget: '155000000.00',
        itemCount: 40,
        atTodayRates: '0.00',
      },
      {
        phaseId: costId(103),
        phase: 'superstructure',
        budget: '930000000.00',
        originalBudget: '880000000.00',
        itemCount: 84,
        atTodayRates: '38400000.00',
      },
    ],
    itemCount: 612,
    ...overrides,
  }
}
