import type { SubscriptionMoney } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { creditLine, heldLine, moneyLine, overdueLine, planHeaderLine } from './plan-card-words'

const money: SubscriptionMoney = {
  subscriptionId: '01900000-0000-7000-8000-000000000001',
  currency: 'GBP',
  contractTotal: '42000.00',
  received: '22400.00',
  balance: '19600.00',
  credit: '0.00',
  held: '0.00',
  percentPaid: 53,
  clearedPercentPaid: 53,
  depositAmount: '12600.00',
  depositReceived: '12600.00',
  depositPaid: true,
  nextDue: { dueOn: '2027-01-14', amount: '2450.00' },
  overdue: { amount: '2450.00', oldestDueOn: '2026-11-20', days: 23, bucket: '1-30' },
  fullyPaid: false,
  refund: null,
}

describe('plan card words', () => {
  it('says what was received of the total in the plan currency, with the percentage', () => {
    expect(moneyLine(money)).toBe('Received £22,400.00 of £42,000.00 · 53%')
    // An ended sale's rows are void: what was received and when it ended, never "of £0.00 · 0%".
    expect(moneyLine(money, true)).toBe('Received £22,400.00')
  })

  it('says how much is overdue and for how long, or nothing', () => {
    expect(overdueLine(money)).toBe('£2,450.00 · 23 days')
    expect(overdueLine({ ...money, overdue: null })).toBeNull()
  })

  it('says what was kept as credit and how much is held for AML review', () => {
    const over = {
      ...money,
      received: '77600000.00',
      contractTotal: '72000000.00',
      credit: '5600000.00',
      held: '6000000.00',
      currency: 'NGN' as const,
    }
    expect(creditLine(over)).toBe('Credit ₦5,600,000.00 kept')
    expect(heldLine(over)).toBe('of which ₦6,000,000.00 held for AML review')
    expect(creditLine(money)).toBeNull()
    expect(heldLine(money)).toBeNull()
  })
})

describe('planHeaderLine', () => {
  it('adds the last reschedule’s day to the plan as sold', () => {
    expect(planHeaderLine('12 months · deposit ₦21,600,000.00', '2026-12-20')).toBe(
      '12 months · deposit ₦21,600,000.00 · rescheduled 20 Dec 2026',
    )
  })

  it('leaves a plan never rescheduled as it is', () => {
    expect(planHeaderLine('12 months', null)).toBe('12 months')
  })
})
