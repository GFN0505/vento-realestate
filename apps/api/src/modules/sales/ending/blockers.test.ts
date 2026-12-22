import type { SubscriptionMoney } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { blockersFrom, type EndFacts } from './blockers'

// What blocks an ending, pure (plan §5, question 3): the order shown and the staff wording.

const money = (o: Partial<SubscriptionMoney> = {}): SubscriptionMoney => ({
  subscriptionId: '01936f1e-8b2a-7c3d-9e4f-5a6b7c8d9e0f',
  currency: 'NGN',
  contractTotal: '85000000.00',
  received: '25500000.00',
  balance: '59500000.00',
  credit: '0.00',
  held: '0.00',
  percentPaid: 30,
  clearedPercentPaid: 30,
  depositAmount: '25500000.00',
  depositReceived: '25500000.00',
  depositPaid: true,
  nextDue: null,
  overdue: null,
  fullyPaid: false,
  refund: null,
  ...o,
})

const facts = (o: Partial<EndFacts> = {}): EndFacts => ({
  number: 7,
  status: 'active',
  kind: 'cancelled',
  money: money(),
  heldReceipt: null,
  waitingReversal: null,
  waitingEnd: null,
  waitingReschedule: null,
  ...o,
})

const reasons = (f: EndFacts) => blockersFrom(f).map((b) => b.reason)

describe('blockersFrom', () => {
  it('lets an offered or active sale be cancelled', () => {
    expect(blockersFrom(facts())).toEqual([])
    expect(blockersFrom(facts({ status: 'offered' }))).toEqual([])
  })

  it('refuses ended and fully paid sales, with words for each', () => {
    expect(blockersFrom(facts({ status: 'completed' }))[0]?.message).toBe(
      "SUB-0007 is paid in full, so it can't be cancelled.",
    )
    expect(blockersFrom(facts({ status: 'lapsed' }))[0]?.message).toBe(
      'Only offered or active sales can be cancelled.',
    )
    expect(blockersFrom(facts({ status: 'offered', kind: 'defaulted' }))[0]?.message).toBe(
      'Only active subscriptions can be marked as defaulted. Cancel the offer instead.',
    )
  })

  it('refuses a sale paid in full whatever its status, with nothing else listed', () => {
    const paid = money({ fullyPaid: true, balance: '0.00', percentPaid: 100 })
    expect(reasons(facts({ status: 'offered', money: paid }))).toEqual(['fully_paid'])
    expect(reasons(facts({ kind: 'defaulted', money: paid }))).toEqual(['fully_paid'])
    expect(
      blockersFrom(facts({ kind: 'defaulted', status: 'completed', money: paid }))[0]?.message,
    ).toBe("SUB-0007 is paid in full, so it can't be marked as defaulted.")
  })

  it('needs an overdue amount, of any age, to default', () => {
    expect(reasons(facts({ kind: 'defaulted' }))).toEqual(['not_overdue'])
    const overdue = {
      amount: '100.00',
      oldestDueOn: '2026-12-14',
      days: 1,
      bucket: '1-30' as const,
    }
    expect(reasons(facts({ kind: 'defaulted', money: money({ overdue }) }))).toEqual([])
  })

  it('lists held cash, then a waiting reversal, then a waiting ending, with their ids', () => {
    const b = blockersFrom(
      facts({
        money: money({ held: '6000000.00' }),
        heldReceipt: { id: 'r1', number: 12 },
        waitingReversal: { receiptId: 'r2', number: 13, requestId: 'q1' },
        waitingEnd: 'q2',
      }),
    )
    expect(b.map((x) => [x.reason, x.receiptId, x.requestId])).toEqual([
      ['cash_held', 'r1', null],
      ['reversal_waiting', 'r2', 'q1'],
      ['end_waiting', null, 'q2'],
    ])
    expect(b[0]?.message).toBe(
      '₦6,000,000.00 is held for AML review on this sale (RCT-0012). Clear it or reverse it before ending the sale.',
    )
  })

  it('lists a waiting reschedule last, in its own words (slice 8)', () => {
    const b = blockersFrom(facts({ waitingEnd: 'q2', waitingReschedule: 'q3' }))
    expect(b.map((x) => [x.reason, x.requestId])).toEqual([
      ['end_waiting', 'q2'],
      ['reschedule_waiting', 'q3'],
    ])
    expect(b[1]?.message).toBe(
      'A new schedule is waiting for approval on SUB-0007. Decide it first.',
    )
  })
})
