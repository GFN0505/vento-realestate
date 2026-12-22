import type { SubscriptionDraft } from '@vento/shared'

/** A New subscription draft as the API gives it: Phase 2 prices, two plans, Adaeze in Lagos. */
export function draftFixture(patch: Partial<SubscriptionDraft> = {}): SubscriptionDraft {
  return {
    unit: {
      id: '01900000-0000-7000-8000-0000000000a1',
      number: 'A-14',
      typeName: '3-bed terrace',
      projectId: '01900000-0000-7000-8000-0000000000b1',
      projectName: 'Victoria Gardens Phase 2',
      entityId: '01900000-0000-7000-8000-0000000000c1',
      entityName: 'Victoria Gardens Dev. Ltd',
    },
    priceList: {
      id: '01900000-0000-7000-8000-0000000000d1',
      name: 'Phase 2 prices',
      since: '2026-11-01',
    },
    listPrice: '85000000.00',
    charges: [
      {
        position: 1,
        name: 'Legal fee',
        basis: 'percent',
        percent: '5.0000',
        amountNgn: '4250000.00',
        due: 'with_deposit',
      },
    ],
    plans: [
      {
        id: '01900000-0000-7000-8000-0000000000e1',
        name: '24 months',
        depositMinPercent: '30.00',
        maxMonths: 24,
        priceChangePercent: '12.00',
        isDefault: true,
        version: 1,
      },
      {
        id: '01900000-0000-7000-8000-0000000000e2',
        name: 'Outright',
        depositMinPercent: '100.00',
        maxMonths: 0,
        priceChangePercent: '-5.00',
        isDefault: false,
        version: 1,
      },
    ],
    defaultPlanId: '01900000-0000-7000-8000-0000000000e1',
    discountLimitPercent: '5.00',
    fxTolerancePercent: '5.00',
    offerDays: 7,
    today: '2026-12-07',
    offerValidUntil: '2026-12-14',
    buyer: {
      id: '01900000-0000-7000-8000-0000000000f1',
      name: 'Adaeze Okonkwo',
      country: 'NG',
      defaultCurrency: 'NGN',
      kyc: { status: 'verified', decidedOn: '2026-11-12', idExpired: false },
      emailMasked: 'a••••@example.com',
    },
    lastRates: { GBP: { rate: '1960.000000', source: 'cbn_official', date: '2026-12-06' } },
    sourceOfFundsAt: '50000000.00',
    heldFor: null,
    refusal: null,
    ...patch,
  }
}
