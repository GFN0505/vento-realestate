import { describe, expect, it } from 'vitest'
import { billSteps } from './bill-steps'
import { paymentFixture, previewFixture } from './pay.fixture'
import {
  accountOptionText,
  afterPaymentText,
  noteWarns,
  owedToText,
  reverseConsequence,
  whtGroups,
} from './pay-words'

const [cement] = previewFixture().lines
if (!cement) throw new Error('the fixture has a line')

describe('Bill payment words', () => {
  it('names an account with what the books show in it, short', () => {
    expect(accountOptionText({ label: 'Wema ··6789', balance: '612500000.00' })).toBe(
      'Wema ··6789 · ₦613m',
    )
    expect(accountOptionText({ label: 'Wema ··6789', balance: null })).toBe('Wema ··6789')
  })

  it('sums WHT per category, rate and tax office, and leaves exempt lines to the notes', () => {
    const lines = [
      cement,
      { ...cement, position: 2, amount: '108000.00' },
      { ...cement, position: 3, category: 'building_construction' as const, amount: '250000.00' },
      { ...cement, position: 4, rate: null, amount: '0.00', exemption: 'small_payer' as const },
    ]
    expect(whtGroups(lines).map((g) => `${g.text} ${g.to}`)).toEqual([
      'WHT 2% · supply of goods: ₦500,000.00 kept back to the NRS',
      'WHT 2% · building construction: ₦250,000.00 kept back to the NRS',
    ])
  })

  it('warns in amber about no TIN and crossing the limit, and informs about exemptions', () => {
    expect(noteWarns('No TIN: WHT doubled. Add BUA Distributors Ltd’s TIN to withhold 2%.')).toBe(
      true,
    )
    expect(
      noteWarns(
        'This takes payments to BUA past ₦8,000,000.00 this month, so WHT applies from this payment.',
      ),
    ).toBe(true)
    expect(noteWarns('BUA Distributors Ltd declared itself a small company: no WHT.')).toBe(false)
  })

  it('names who WHT is owed to once, however many lines', () => {
    expect(owedToText(['NRS', 'NRS'])).toBe('the NRS')
    expect(owedToText(['NRS', 'Ogun State IRS'])).toBe('the NRS and Ogun State IRS')
  })

  it('says what a reversal does once someone else approves it', () => {
    expect(reverseConsequence(paymentFixture(), 'BUA Distributors Ltd')).toBe(
      'Nothing changes until someone else approves. Then ₦21,070,000.00 goes back on what you owe BUA Distributors Ltd, ₦392,000.00 WHT comes off what is owed to the NRS, and JE-0231 is reversed on that date.',
    )
  })

  it('says after payment what is kept back and for whom, leaving reversed payments out', () => {
    expect(afterPaymentText([paymentFixture()], 'Victoria Gardens Dev. Ltd')).toEqual({
      title: 'WHT ₦392,000.00 kept back',
      detail: 'Owed to the NRS by Victoria Gardens Dev. Ltd',
    })
    const reversed = paymentFixture({
      reversal: {
        state: 'reversed',
        reason: 'Paid twice',
        by: 'Olumide Bankole',
        on: '2026-12-14',
        entry: null,
        requestId: null,
      },
    })
    expect(afterPaymentText([reversed], 'Victoria Gardens Dev. Ltd')).toBeNull()
  })
})

describe('Bill steps', () => {
  const none = { payments: [] }
  it('adds Paid after Approved, saying what is left while part paid', () => {
    expect(billSteps({ status: 'approved', outstanding: '21070000.00', ...none }, true)).toEqual({
      steps: ['Bill received', 'Matched', 'Approved', 'Paid'],
      current: 3,
      done: 3,
      note: null,
    })
    expect(
      billSteps({ status: 'part_paid', outstanding: '13437500.00', ...none }, true)?.steps[3],
    ).toBe('Part paid · ₦13.4m left')
    expect(billSteps({ status: 'paid', outstanding: '0.00', ...none }, true)).toMatchObject({
      done: 4,
    })
    expect(billSteps({ status: 'void', outstanding: '0.00', ...none }, true)).toBeNull()
  })

  it('adds WHT remitted and Credit note with WHT kept back, current until it’s remitted', () => {
    const paid = { status: 'paid' as const, outstanding: '0.00' }
    expect(
      billSteps({ ...paid, payments: [paymentFixture({ dueOn: '2027-01-21' })] }, true),
    ).toEqual({
      steps: ['Bill received', 'Matched', 'Approved', 'Paid', 'WHT remitted', 'Credit note'],
      current: 4,
      done: 4,
      note: null,
    })
  })

  it('ticks both once the WHT is remitted, naming the credit note', () => {
    const remitted = paymentFixture({
      remittance: {
        id: '0193a000-0000-7000-8000-000000000f01',
        paidOn: '2027-01-15',
        reference: 'NRS-WHT-2027-01-0048817',
        authorityLabel: 'NRS',
        creditNote: { id: '0193a000-0000-7000-8000-000000000f02', number: 'WHT-CN-0001' },
      },
    })
    expect(billSteps({ status: 'paid', outstanding: '0.00', payments: [remitted] }, true)).toEqual({
      steps: ['Bill received', 'Matched', 'Approved', 'Paid', 'WHT remitted', 'WHT-CN-0001'],
      current: 6,
      done: 6,
      // Step 6 opens the credit note's PDF.
      note: { index: 5, id: '0193a000-0000-7000-8000-000000000f02', number: 'WHT-CN-0001' },
    })
    // Without Taxes, a remitted payment still shows its tax steps.
    expect(
      billSteps({ status: 'paid', outstanding: '0.00', payments: [remitted] }, false)?.steps,
    ).toHaveLength(6)
  })

  it('leaves the tax steps out without Taxes while nothing is remitted', () => {
    const due = paymentFixture({ dueOn: '2027-01-21' })
    expect(
      billSteps({ status: 'paid', outstanding: '0.00', payments: [due] }, false)?.steps,
    ).toEqual(['Bill received', 'Matched', 'Approved', 'Paid'])
  })

  it('leaves the tax steps out when no WHT was kept back, or the payment was reversed', () => {
    const noWht = paymentFixture({ wht: '0.00' })
    const reversed = paymentFixture({
      reversal: {
        state: 'reversed',
        reason: 'Paid twice',
        by: 'Olumide Bankole',
        on: '2026-12-14',
        entry: null,
        requestId: null,
      },
    })
    for (const p of [noWht, reversed]) {
      expect(
        billSteps({ status: 'paid', outstanding: '0.00', payments: [p] }, true)?.steps,
      ).toHaveLength(4)
    }
  })
})
