import { describe, expect, it } from 'vitest'
import { billFixture, draftFixture, vendorTaxFixture } from './bill.fixture'
import { billVatFor, vatRuleFor } from './bill-vat'

// The live footer's VAT follows the bill date as typed, from the rule on that date.

const TEN = { rate: '10.0000', source: 'Test rule', verified: false }
const SEVEN = { rate: '7.5000', source: 'VAT Act', verified: true }

describe('vatRuleFor', () => {
  const draft = draftFixture({ billDate: '2026-12-29', vatRule: SEVEN })

  it('uses the starting read on its own date, and the read for any other date', () => {
    expect(vatRuleFor(draft, undefined, '2026-12-29', undefined)).toEqual(SEVEN)
    expect(
      vatRuleFor(draft, undefined, '2027-02-01', { billDate: '2027-02-01', vatRule: TEN }),
    ).toEqual(TEN)
    expect(
      vatRuleFor(draft, undefined, '1990-01-01', { billDate: '1990-01-01', vatRule: null }),
    ).toBeNull()
  })

  it('keeps a saved draft’s rule on its own date, and the one on screen while a read is out', () => {
    const bill = billFixture({ billDate: '2026-12-20', vatRule: TEN })
    expect(vatRuleFor(draft, bill, '2026-12-20', undefined)).toEqual(TEN)
    expect(vatRuleFor(draft, bill, '2026-12-22', undefined)).toEqual(TEN)
    expect(
      vatRuleFor(draft, bill, '2026-12-22', { billDate: '2026-12-22', vatRule: SEVEN }),
    ).toEqual(SEVEN)
  })
})

describe('billVatFor', () => {
  it('works with the rule’s rate, says so when the date has none, and none when unregistered', () => {
    const vendor = vendorTaxFixture({ vatRegistered: true })
    expect(billVatFor(TEN, vendor, '2027-02-01')).toEqual({
      rate: '10.0000',
      noVatWords: '',
      missing: null,
    })
    expect(billVatFor(null, vendor, '1990-01-01')).toMatchObject({
      rate: null,
      noVatWords: 'No VAT rate for this date yet.',
      missing: expect.stringContaining('1 Jan 1990'),
    })
    const small = vendorTaxFixture({ vatRegistered: false, name: 'Lagos Roofing Co.' })
    expect(billVatFor(TEN, small, '2027-02-01')).toMatchObject({
      rate: null,
      noVatWords: "No VAT: Lagos Roofing Co. isn't VAT registered.",
    })
  })
})
