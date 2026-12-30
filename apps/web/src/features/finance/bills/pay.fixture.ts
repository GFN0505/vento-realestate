import type { BillPayment, BillPayPreview, BillPayStart } from '@vento/shared'
import { BILL, VENDOR } from './bill.fixture'

/*
 * The golden thread's payment (Finance slice 9, J-FIN-06 step 3): BILL-0001 to BUA Distributors
 * Ltd, ₦21,070,000.00 left, WHT 2% on supply of goods kept back for the NRS, from Wema ··6789.
 */

export const WEMA = '0193a000-0000-7000-8000-000000000c11'
export const ZENITH = '0193a000-0000-7000-8000-000000000c12'
export const PAYMENT = '0193a000-0000-7000-8000-000000000d01'
export const REVERSAL_REQUEST = '0193a000-0000-7000-8000-000000000d11'

export function payStartFixture(patch: Partial<BillPayStart> = {}): BillPayStart {
  return {
    billId: BILL,
    number: 'BILL-0001',
    version: 4,
    vendor: { id: VENDOR, name: 'BUA Distributors Ltd' },
    companyName: 'Victoria Gardens Dev. Ltd',
    total: '21070000.00',
    paid: '0.00',
    outstanding: '21070000.00',
    billDate: '2026-12-03',
    today: '2026-12-29',
    firstOpenDay: '2026-12-03',
    accounts: [{ id: WEMA, label: 'Wema ··6789', balance: '612500000.00' }],
    blocked: null,
    ...patch,
  }
}

export function previewFixture(patch: Partial<BillPayPreview> = {}): BillPayPreview {
  return {
    settle: '21070000.00',
    settlesRest: true,
    wht: '392000.00',
    bank: '20678000.00',
    lines: [
      {
        position: 1,
        description: 'Cement 42.5R',
        category: 'supply_goods',
        base: '19600000.00',
        rate: '2.0000',
        doubled: false,
        amount: '392000.00',
        authority: { kind: 'nrs', state: null, label: 'NRS' },
        exemption: null,
      },
    ],
    notes: [],
    verified: false,
    refusal: null,
    ...patch,
  }
}

export function paymentFixture(patch: Partial<BillPayment> = {}): BillPayment {
  return {
    id: PAYMENT,
    paidOn: '2026-12-12',
    account: 'Wema ··6789',
    reference: '0045219877',
    settled: '21070000.00',
    wht: '392000.00',
    bank: '20678000.00',
    recordedBy: 'Aisha Bello',
    entry: { id: '0193a000-0000-7000-8000-000000000e01', number: 'JE-0231' },
    whtLines: previewFixture().lines,
    reversal: null,
    ...patch,
  }
}
