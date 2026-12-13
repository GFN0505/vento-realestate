import type { SubscriptionMoney } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { moneyLine, overdueLine } from './plan-card-words'

const money: SubscriptionMoney = {
  subscriptionId: '01900000-0000-7000-8000-000000000001',
  currency: 'GBP',
  contractTotal: '42000.00',
  received: '22400.00',
  balance: '19600.00',
  credit: '0.00',
  percentPaid: 53,
  depositAmount: '12600.00',
  depositReceived: '12600.00',
  depositPaid: true,
  nextDue: { dueOn: '2027-01-14', amount: '2450.00' },
  overdue: { amount: '2450.00', oldestDueOn: '2026-11-20', days: 23, bucket: '1-30' },
  fullyPaid: false,
}

describe('plan card words', () => {
  it('says what was received of the total in the plan currency, with the percentage', () => {
    expect(moneyLine(money)).toBe('Received £22,400.00 of £42,000.00 · 53%')
  })

  it('says how much is overdue and for how long, or nothing', () => {
    expect(overdueLine(money)).toBe('£2,450.00 · 23 days')
    expect(overdueLine({ ...money, overdue: null })).toBeNull()
  })
})
