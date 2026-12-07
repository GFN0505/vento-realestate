import { describe, expect, it } from 'vitest'
import { quantityText, rateNews, workingLine } from './boq-words'

const material = (changePercent: string | null, rate = '9800.00') => ({
  material: {
    id: '0193a000-0000-7000-8000-000000000001',
    name: 'Cement 42.5R',
    latest: { rate, rateOn: '2026-11-25' },
    changePercent,
  },
})

describe('BoQ words', () => {
  it('writes quantities as the QS does', () => {
    expect(quantityText('18400.000')).toBe('18,400')
    expect(quantityText('2.500')).toBe('2.5')
    expect(quantityText('0.125')).toBe('0.125')
    expect(workingLine({ quantity: '18400.000', unit: 'bag', rate: '8600.00' })).toBe(
      '18,400 bags × ₦8,600',
    )
  })

  it("puts the material's latest price beside the BoQ rate, with the change in words", () => {
    expect(rateNews(material('14.0'))?.text).toBe('₦9,800 · ↑ 14.0% since BoQ')
    expect(rateNews(material('-2.1', '8420.00'))?.text).toBe('₦8,420 · ↓ 2.1% since BoQ')
    expect(rateNews(material('0.0', '8600.00'))?.text).toBe('₦8,600 · no change since BoQ')
  })

  it('says nothing without a link or a latest price', () => {
    expect(rateNews({ material: null })).toBeNull()
    expect(rateNews(material(null))).toBeNull()
  })
})
