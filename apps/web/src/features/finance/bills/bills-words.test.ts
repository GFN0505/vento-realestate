import { describe, expect, it } from 'vitest'
import {
  BILL_CHIP_OPTIONS,
  BILLS_COPY,
  billBadge,
  differsByText,
  vatRateLabel,
} from './bills-words'

describe('Bills words', () => {
  it('offers the chips in the plan’s order', () => {
    expect(BILL_CHIP_OPTIONS.map((c) => c.label)).toEqual([
      'To pay',
      'Waiting for approval',
      'Drafts',
      'Paid',
      'All',
    ])
  })

  it('gives each status its tone', () => {
    expect(billBadge('waiting')).toMatchObject({ label: 'Waiting for approval', tone: 'amber' })
    expect(billBadge('void').tone).toBe('rose')
    expect(billBadge('paid').tone).toBe('emerald')
    expect(billBadge('part_paid')).toMatchObject({ label: 'Part paid', tone: 'amber' })
  })

  it('says what is left on a part-paid bill, short', () => {
    expect(BILLS_COPY.left('13437500.00')).toBe('₦13.4m left')
  })

  it('says rates and differences plainly', () => {
    expect(vatRateLabel('7.5000')).toBe('VAT 7.5%')
    expect(differsByText('-0.40')).toBe('Differs by ₦0.40')
  })
})
