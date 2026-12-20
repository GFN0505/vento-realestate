import type { RefundDueRow } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { collectedTileWords, refundQueueRows } from './finance-home-words'

const femi: RefundDueRow = {
  refundId: '01a29092-0000-7000-8000-000000000001',
  subscriptionId: '01a29092-0000-7000-8000-000000000002',
  subscriptionNumber: 'SUB-0098',
  buyerName: 'Femi Adebayo',
  unitNumber: 'C-12',
  projectName: 'Lekki Pearl',
  currency: 'NGN',
  due: '23800000.00',
  outstanding: '13800000.00',
  recordedOn: '2026-11-20',
}

describe('Finance home words', () => {
  it('reads Collected this month with the share of what fell due', () => {
    expect(
      collectedTileWords({
        amountNgn: '184000000.00',
        count: 41,
        dueThisMonthNgn: '224000000.00',
        paidOfDuePercent: 82,
      }),
    ).toEqual({ value: '₦184m', detail: '82% of what fell due' })
    expect(
      collectedTileWords({
        amountNgn: '0.00',
        count: 0,
        dueThisMonthNgn: '0.00',
        paidOfDuePercent: null,
      }).detail,
    ).toBe('No receipts yet')
    expect(
      collectedTileWords({
        amountNgn: '5000000.00',
        count: 2,
        dueThisMonthNgn: '0.00',
        paidOfDuePercent: null,
      }).detail,
    ).toBe('Nothing fell due this month')
  })

  it('names a part-paid refund with what is left of what is due, late from 30 days', () => {
    const [row] = refundQueueRows([femi], new Date('2026-12-20T10:00:00Z'))
    expect(row).toMatchObject({
      subscriptionId: femi.subscriptionId,
      title: 'Refund due · SUB-0098',
      meta: '₦13,800,000.00 left of ₦23,800,000.00 · Femi Adebayo · Lekki Pearl C-12',
      due: { text: 'Ended 20 Nov', tone: 'rose' },
      action: 'Record refund payment',
    })
  })

  it('shows the whole refund when nothing is paid yet, amber while it is young', () => {
    const fresh = {
      ...femi,
      outstanding: femi.due,
      currency: 'GBP' as const,
      recordedOn: '2026-12-15',
    }
    const [row] = refundQueueRows([fresh], new Date('2026-12-20T10:00:00Z'))
    expect(row?.meta).toBe('£23,800,000.00 to refund · Femi Adebayo · Lekki Pearl C-12')
    expect(row?.due).toEqual({ text: 'Ended 15 Dec', tone: 'amber' })
  })

  it('compares amounts as decimals, not as text', () => {
    const [row] = refundQueueRows([{ ...femi, due: '23800000.00', outstanding: '23800000.0' }])
    expect(row?.meta).toBe('₦23,800,000.00 to refund · Femi Adebayo · Lekki Pearl C-12')
  })
})
