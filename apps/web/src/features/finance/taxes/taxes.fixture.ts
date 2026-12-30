import type { CreditNoteRow, RemitStart, RemittanceRow, TaxesMonth, WhtPeriod } from '@vento/shared'

/*
 * The golden thread's December WHT (Finance slice 10, J-FIN-06 step 4): Victoria Gardens Dev. Ltd
 * kept back ₦392,000.00 from BUA and ₦500,000.00 from Lagos Roofing for the NRS, due 21 Jan 2027,
 * and ₦40,000.00 from Ade Okafor for Ogun State IRS. All fictional.
 */

export const VG = '0193a000-0000-7000-8000-00000000a001'
export const PARKVIEW = '0193a000-0000-7000-8000-00000000a002'
export const REMITTANCE = '0193a000-0000-7000-8000-00000000b001'
export const NOTE_1 = '0193a000-0000-7000-8000-00000000b011'
export const NOTE_2 = '0193a000-0000-7000-8000-00000000b012'
export const WEMA = '0193a000-0000-7000-8000-00000000c011'
export const ZENITH = '0193a000-0000-7000-8000-00000000c012'
export const REQUEST = '0193a000-0000-7000-8000-00000000d011'
export const BUA = '0193a000-0000-7000-8000-00000000a0b1'
export const ENTRY = '0193a000-0000-7000-8000-00000000e001'

export const NRS_KEY = { entityId: VG, month: '2026-12', authority: 'nrs', state: null } as const
export const OGUN_KEY = {
  entityId: VG,
  month: '2026-12',
  authority: 'state',
  state: 'Ogun',
} as const

export function remittanceFixture(patch: Partial<RemittanceRow> = {}): RemittanceRow {
  return {
    id: REMITTANCE,
    paidOn: '2027-01-15',
    reference: 'NRS-WHT-2027-01-0048817',
    amount: '892000.00',
    paymentCount: 2,
    account: 'Wema ··6789',
    entry: { id: ENTRY, number: 'JE-0240' },
    recordedBy: 'Aisha Bello',
    creditNotes: {
      count: 2,
      first: 'WHT-CN-0001',
      last: 'WHT-CN-0002',
      emailed: 0,
      queued: 0,
      noEmail: 0,
      noEmailVendors: 0,
      failed: 0,
    },
    reversal: null,
    reversalEnded: null,
    ...patch,
  }
}

export const notes = (patch: Partial<RemittanceRow['creditNotes']>) => ({
  ...remittanceFixture().creditNotes,
  ...patch,
})

export function periodFixture(patch: Partial<WhtPeriod> = {}): WhtPeriod {
  return {
    key: { ...NRS_KEY },
    authorityLabel: 'NRS',
    withheld: '892000.00',
    remitted: '0.00',
    left: '892000.00',
    paymentCount: 2,
    leftCount: 2,
    vendors: 2,
    dueOn: '2027-01-21',
    dueWords: 'Due 21 Jan 2027',
    state: 'due',
    daysLate: null,
    remittances: [],
    reversalsWaiting: 0,
    can: { remit: true, export: true, email: true, reverse: true },
    ...patch,
  }
}

/** December, remitted on 15 Jan 2027 with both credit notes issued. */
export const remittedPeriod = (patch: Partial<WhtPeriod> = {}) =>
  periodFixture({
    remitted: '892000.00',
    left: '0.00',
    leftCount: 0,
    state: 'remitted',
    dueWords: 'Remitted 15 Jan 2027',
    remittances: [remittanceFixture()],
    ...patch,
  })

export const ogunPeriod = (patch: Partial<WhtPeriod> = {}) =>
  periodFixture({
    key: { ...OGUN_KEY },
    authorityLabel: 'Ogun State IRS',
    withheld: '40000.00',
    left: '40000.00',
    paymentCount: 1,
    leftCount: 1,
    vendors: 1,
    dueOn: '2027-01-30',
    dueWords: 'Due 30 Jan 2027',
    ...patch,
  })

export function monthFixture(patch: Partial<TaxesMonth> = {}): TaxesMonth {
  return {
    month: '2026-12',
    label: 'December 2026',
    today: '2026-12-29',
    companies: [
      {
        entityId: VG,
        name: 'Victoria Gardens Dev. Ltd',
        books: {
          entityId: VG,
          companyName: 'Victoria Gardens Dev. Ltd',
          state: 'ready',
          ledgerStartOn: '2026-11-30',
          catchUp: null,
          lockedThrough: null,
        },
        periods: [periodFixture(), ogunPeriod()],
        earlier: [],
      },
    ],
    verified: true,
    ...patch,
  }
}

export function remitStartFixture(patch: Partial<RemitStart> = {}): RemitStart {
  return {
    key: { ...NRS_KEY },
    companyName: 'Victoria Gardens Dev. Ltd',
    authorityLabel: 'NRS',
    paidOn: '2026-12-29',
    amount: '892000.00',
    count: 2,
    vendors: 2,
    dueOn: '2027-01-21',
    today: '2026-12-29',
    firstDay: '2026-12-01',
    accounts: [{ id: WEMA, label: 'Wema ··6789', balance: '612500000.00' }],
    blocked: null,
    ...patch,
  }
}

export function creditNoteFixture(patch: Partial<CreditNoteRow> = {}): CreditNoteRow {
  return {
    id: NOTE_1,
    number: 'WHT-CN-0001',
    vendor: 'BUA Distributors Ltd',
    vendorId: BUA,
    wht: '392000.00',
    email: 'not_sent',
    emailedAt: null,
    cancelled: false,
    ...patch,
  }
}
