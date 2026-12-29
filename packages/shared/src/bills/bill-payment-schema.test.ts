import { describe, expect, it } from 'vitest'
import { billPayPreviewInput, payBillInput } from './bill-payment-schema'
import {
  billPaidNotice,
  billPartPaidNotice,
  crossesLimitWords,
  noTinWords,
  overBalanceText,
  overOutstandingMessage,
  paidBeforeBillMessage,
  smallPayerWords,
  whtAuthorityLabel,
  whtKeptBackText,
  whtMemo,
  whtNoteWarns,
} from './bill-payment-words'
import { updateVendorTaxInput } from './schema'

// Finance slice 9 plan §4: the payment inputs and the words the sheet and the API share.

const ID = '01936f1e-8b2a-7c3d-9e4f-000000000001'
const pay = {
  billId: ID,
  version: 3,
  requestKey: ID,
  settle: '21070000',
  paidOn: '2026-12-29',
  collectionAccountId: ID,
}

describe('payBillInput', () => {
  it('takes the browser’s request key, a v4 UUID, and refuses one that isn’t a UUID', () => {
    const v4 = '3f2b8c1e-9d4a-4f6b-8e2c-1a5d7b9c0e3f'
    expect(payBillInput.parse({ ...pay, requestKey: v4 }).requestKey).toBe(v4)
    expect(payBillInput.safeParse({ ...pay, requestKey: 'key-1' }).success).toBe(false)
  })

  it('takes money as text with kobo, and refuses zero, a float shape and extra keys', () => {
    expect(payBillInput.parse(pay).settle).toBe('21070000.00')
    expect(payBillInput.safeParse({ ...pay, settle: '0' }).success).toBe(false)
    expect(payBillInput.safeParse({ ...pay, settle: '1e5' }).success).toBe(false)
    expect(payBillInput.safeParse({ ...pay, extra: 1 }).success).toBe(false)
    expect(payBillInput.safeParse({ ...pay, bankReference: 'x'.repeat(61) }).success).toBe(false)
  })

  it('the preview needs a version and a real day', () => {
    const input = { billId: ID, version: 1, settle: '10.00', paidOn: '2026-12-29' }
    expect(billPayPreviewInput.safeParse(input).success).toBe(true)
    expect(billPayPreviewInput.safeParse({ ...input, version: 0 }).success).toBe(false)
    expect(billPayPreviewInput.safeParse({ ...input, paidOn: '29/12/2026' }).success).toBe(false)
  })
})

describe('updateVendorTaxInput: declared a small company', () => {
  const v = {
    vendorId: ID,
    version: 1,
    resident: true,
    state: null,
    taxId: { action: 'keep' },
  }
  it('needs the day it declared, only when ticked', () => {
    expect(updateVendorTaxInput.safeParse({ ...v, smallBusiness: true }).success).toBe(false)
    expect(
      updateVendorTaxInput.safeParse({
        ...v,
        smallBusiness: true,
        smallCompanyDeclaredOn: '2026-12-01',
      }).success,
    ).toBe(true)
    expect(updateVendorTaxInput.safeParse({ ...v, smallBusiness: false }).success).toBe(true)
  })
})

describe('bill payment words', () => {
  it('says what is kept back and for whom', () => {
    expect(whtKeptBackText('2.0000', 'supply_goods', '392000.00')).toBe(
      'WHT 2% · supply of goods: ₦392,000.00 kept back',
    )
    expect(whtAuthorityLabel('state', 'Ogun')).toBe('Ogun State IRS')
    expect(whtAuthorityLabel('nrs', null)).toBe('NRS')
    expect(billPaidNotice('BILL-0001', '392000.00', ['NRS'])).toBe(
      'BILL-0001 paid · ₦392,000.00 WHT kept back for the NRS',
    )
    expect(billPartPaidNotice('BILL-0002', '13437500.00')).toBe(
      'BILL-0002 part paid · ₦13,437,500.00 left',
    )
    const memo = (multiplier: string) =>
      whtMemo({ rate: '4.0000', category: 'building_construction', state: 'Ogun', multiplier })
    expect(memo('2.0000')).toBe('WHT 4% · building construction · Ogun · no TIN, doubled')
    expect(memo('1.5000')).toBe('WHT 4% · building construction · Ogun · no TIN, × 1.5')
    expect(memo('1.0000')).toBe('WHT 4% · building construction · Ogun')
  })

  it('refuses in the spec’s words', () => {
    expect(overOutstandingMessage('13437500.00', 'BILL-0002')).toBe(
      'Only ₦13,437,500.00 is left to pay on BILL-0002.',
    )
    expect(paidBeforeBillMessage('2026-12-03', 'BILL-0001')).toBe(
      'Date it on or after 3 Dec 2026, when BILL-0001 was booked.',
    )
    expect(noTinWords('Lagos Roofing Co.', 'company', '2.0000')).toBe(
      'No TIN: WHT doubled. Add Lagos Roofing Co.’s TIN to withhold 2%.',
    )
    expect(
      smallPayerWords({
        company: 'Victoria Gardens Dev. Ltd',
        vendor: 'BUA',
        limit: '8000000.0000',
        soFar: '1200000.00',
      }),
    ).toBe(
      'Victoria Gardens Dev. Ltd is a small company: no WHT while this month’s payments to BUA stay within ₦8,000,000.00 (₦1,200,000.00 so far).',
    )
    expect(crossesLimitWords('BUA', '8000000.0000')).toBe(
      'This takes payments to BUA past ₦8,000,000.00 this month, so WHT applies from this payment.',
    )
  })

  it('ends a possessive on s with the apostrophe alone, and says which notes warn', () => {
    const note = noTinWords('Lagos Services', 'company', null)
    expect(note).toBe('No TIN: WHT doubled. Add Lagos Services’ TIN.')
    expect(whtNoteWarns(note)).toBe(true)
    expect(whtNoteWarns(crossesLimitWords('BUA', '8000000.0000'))).toBe(true)
    expect(whtNoteWarns('BUA declared itself a small company: no WHT.')).toBe(false)
  })

  it('says what the books show when an account is at or below zero', () => {
    expect(overBalanceText('4200000.00', 'Wema ··6789')).toBe(
      'More than the ₦4,200,000.00 the books show in Wema ··6789.',
    )
    expect(overBalanceText('-150000.00', 'Wema ··6789')).toBe(
      'The books show Wema ··6789 at −₦150,000.00.',
    )
  })
})
