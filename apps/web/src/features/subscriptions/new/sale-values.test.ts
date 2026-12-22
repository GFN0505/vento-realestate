import { describe, expect, it } from 'vitest'
import { totalPayable } from '../subscription-words'
import { createInput } from './create-input'
import { draftFixture } from './draft.fixture'
import { saleOf, startValues, stepProblems, withPlan } from './sale-values'

const ids = { unitId: 'u', contactId: 'c' }

describe('the New subscription flow values', () => {
  it("starts on the project's default plan at its minimum deposit, in the buyer's currency", () => {
    const v = startValues(draftFixture())
    expect(v).toMatchObject({
      currency: 'NGN',
      deposit: { by: 'percent', value: '30' },
      months: '24',
      emailLetter: true,
    })
  })

  it('starts on a plan the link asked for, and falls back to the default for one not offered', () => {
    const asked = '01900000-0000-7000-8000-0000000000e2'
    expect(startValues(draftFixture(), asked).planId).toBe(asked)
    expect(startValues(draftFixture(), '01900000-0000-7000-8000-00000000ffff').planId).toBe(
      '01900000-0000-7000-8000-0000000000e1',
    )
  })

  it('adds the plan change to the list price and builds the schedule the server will check', () => {
    const d = draftFixture()
    const sale = saleOf(d, startValues(d))
    expect(sale.lines?.planChangeAmount).toBe('10200000.00')
    expect(sale.contract).toBe('95200000.00')
    expect(sale.schedule?.errors).toEqual([])
    expect(sale.schedule?.totals?.deposit).toBe('28560000.00')
    expect(createInput(d, startValues(d), sale, ids).scheduleDigest).toBe(sale.schedule?.digest)
  })

  it('makes Total payable the contract price plus the fees, to the kobo, in pounds too', () => {
    const d = draftFixture({ listPrice: '73500000.00' })
    const v = {
      ...startValues(d),
      currency: 'GBP' as const,
      fx: { rate: '1960.37', source: 'cbn_official' as const, date: '2026-12-07' },
    }
    const sale = saleOf(d, v)
    // ₦73.5m + 12% is £41,992.07; the legal fee's ₦4,250,000.00 is £2,167.96 at ₦1,960.37.
    expect(sale.contract).toBe('41992.07')
    expect(sale.schedule?.totals).toMatchObject({ chargesTotal: '2167.96', total: '44160.03' })
    // The detail's Price card adds the stored figures the same way.
    expect(
      totalPayable({ lines: { contractPrice: '41992.07' }, charges: [{ amount: '2167.96' }] }),
    ).toEqual({ fees: '2167.96', total: '44160.03' })
  })

  it('sends a 7% discount on ₦72,000,000 for approval, worked out to the naira', () => {
    const d = draftFixture({ listPrice: '72000000.00' })
    const v = {
      ...startValues(d),
      discount: {
        on: true,
        kind: 'percent' as const,
        value: '7',
        reason: 'repeat_buyer' as const,
        note: '',
      },
    }
    const sale = saleOf(d, v)
    expect(sale.lines?.discountAmount).toBe('5040000.00')
    expect(sale.needsApproval).toBe(true)
    expect(stepProblems('review', d, v, sale)).toEqual({ approvalReason: 'Tell the approver why.' })
  })

  it('takes a 5% discount at once: exactly at the limit needs no approval', () => {
    const d = draftFixture()
    const v = {
      ...startValues(d),
      discount: {
        on: true,
        kind: 'percent' as const,
        value: '5',
        reason: 'early_bird' as const,
        note: '',
      },
    }
    expect(saleOf(d, v).needsApproval).toBe(false)
  })

  it('fixes a pound price from the typed rate and flags a rate far from the last one', () => {
    const d = draftFixture({ listPrice: '73500000.00' })
    const out = withPlan(startValues(d), d.plans[0] as (typeof d.plans)[number])
    const v = {
      ...out,
      currency: 'GBP' as const,
      fx: { rate: '1960', source: 'cbn_official' as const, date: '2026-12-07' },
    }
    expect(saleOf(d, v).contract).toBe('42000.00')
    expect(saleOf(d, v).needsApproval).toBe(false)
    const far = { ...v, fx: { ...v.fx, rate: '2200' } }
    expect(saleOf(d, far)).toMatchObject({ needsApproval: true, fxOff: '12.24' })
  })

  it('asks for the rate, its source and a reason, field by field', () => {
    const d = draftFixture()
    const v = {
      ...startValues(d),
      currency: 'USD' as const,
      fx: { rate: '', source: '' as const, date: '2026-12-09' },
      discount: {
        on: true,
        kind: 'amount' as const,
        value: '1000000',
        reason: 'other' as const,
        note: '',
      },
    }
    expect(stepProblems('price', d, v, saleOf(d, v))).toEqual({
      fxRate: 'Enter the FX rate and its source.',
      fxSource: 'Choose where the rate is from',
      fxDate: "The rate's date can't be in the future.",
      discountNote: 'Add a note: what is the discount for?',
    })
  })

  it('says why a deposit below the plan minimum is refused', () => {
    const d = draftFixture()
    const v = { ...startValues(d), deposit: { by: 'percent' as const, value: '10' } }
    expect(stepProblems('plan', d, v, saleOf(d, v)).deposit).toMatch(
      /^Deposit must be at least 30%/,
    )
  })
})
