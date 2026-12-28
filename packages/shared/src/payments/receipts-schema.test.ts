import { describe, expect, it } from 'vitest'
import { FX_DATE_AFTER_RECEIVED_MESSAGE, recordReceiptInput } from './receipts-schema'

// Record receipt's rate date (Finance slice 7 PR 3): never after the day the money came in.

const input = (receivedOn: string, fxDate: string) => ({
  subscriptionId: '01900000-0000-7000-8000-000000000001',
  amount: '100.00',
  currency: 'GBP',
  receivedOn,
  method: 'foreign_transfer',
  collectionAccountId: '01900000-0000-7000-8000-000000000002',
  fx: { rate: '1975', source: 'cbn_official', date: fxDate },
  expectedAllocation: 'x',
  emailReceipt: false,
})

describe('a receipt’s rate date', () => {
  it.each([
    ['2026-12-10', '2026-12-10'],
    ['2026-12-10', '2026-12-07'],
  ])('received %s takes a rate dated %s', (on, fx) => {
    expect(recordReceiptInput.safeParse(input(on, fx)).success).toBe(true)
  })

  it('refuses a rate dated after the day received, at the rate date, in words', () => {
    const out = recordReceiptInput.safeParse(input('2026-11-28', '2026-12-28'))
    expect(out.success).toBe(false)
    expect(out.error?.issues).toEqual([
      expect.objectContaining({ path: ['fx', 'date'], message: FX_DATE_AFTER_RECEIVED_MESSAGE }),
    ])
  })

  it('has nothing to check without a rate', () => {
    expect(
      recordReceiptInput.safeParse({ ...input('2026-11-28', '2026-12-28'), fx: null }).success,
    ).toBe(true)
  })
})
