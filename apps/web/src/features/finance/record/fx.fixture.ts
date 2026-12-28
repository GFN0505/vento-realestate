import type { ReceiptDraft } from '@vento/shared'

/* A pound sale's Record receipt draft, for the rate tests. All figures fictional. */

export const SUB = '0190c0de-0000-7000-8000-0000000000a1'
export const ACCOUNT = '0190c0de-0000-7000-8000-0000000000b1'
/** A Monday: the draft's CBN rate is Thursday's (Friday was a holiday). */
export const TODAY = '2026-12-28'

export const CBN_THU = {
  id: '0190c0de-0000-7000-8000-0000000000f1',
  rate: '1975.000000',
  source: 'cbn_official' as const,
  date: '2026-12-24',
  label: 'CBN · Thu 24 Dec 2026',
}

export function poundDraft(over: Partial<ReceiptDraft> = {}): ReceiptDraft {
  return {
    subscription: {
      id: SUB,
      number: 'SUB-0098',
      status: 'active',
      buyerName: 'Chidi Eze',
      unitNumber: 'B-02',
      projectName: 'Parkview Residences',
      entityId: '0190c0de-0000-7000-8000-0000000000d1',
      entityName: 'Parkview Residences SPV Ltd',
      createdOn: '2026-12-01',
    },
    currency: 'GBP',
    money: {} as ReceiptDraft['money'],
    rows: [],
    accounts: [
      {
        id: ACCOUNT,
        bankName: 'Access Bank',
        accountName: 'Parkview GBP',
        accountNumber: '0123454410',
        currency: 'GBP',
      },
    ],
    defaultMethod: 'bank_transfer',
    buyerEmail: null,
    lastRate: { rate: '1960.000000', source: 'cbn_official', date: '2026-12-07' },
    cbnRate: CBN_THU,
    cashRule: null,
    aml: { cashLimits: [], cashByDay: [], saleRate: null, fxTolerancePercent: null },
    ...over,
  }
}
