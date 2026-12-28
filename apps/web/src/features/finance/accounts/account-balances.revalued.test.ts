import { describe, expect, it } from 'vitest'
import { balanceParts } from './account-balances'

const gbp = {
  collectionAccountId: 'g',
  balance: { ngn: '24885000.00', currency: { code: 'GBP' as const, amount: '12600.00' } },
  lastEntryOn: '2026-12-31',
}

describe('a foreign account’s naira once revalued', () => {
  it('names the closing day', () => {
    const parts = balanceParts({ ...gbp, revaluedOn: '2026-12-31', laterBooked: false })
    expect(parts).toEqual({ own: '£12,600.00', naira: '₦24,885,000.00 at the 31 Dec 2026 rate' })
  })

  it('says later money is at booked rates', () => {
    const parts = balanceParts({ ...gbp, revaluedOn: '2026-12-31', laterBooked: true })
    expect(parts.naira).toBe('₦24,885,000.00 revalued 31 Dec 2026, later money at booked rates')
  })
})
