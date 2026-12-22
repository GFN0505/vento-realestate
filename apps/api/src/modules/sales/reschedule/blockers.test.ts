import type { RescheduleLine, SubscriptionMoney } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { type RescheduleBlockerFacts, rescheduleBlockersFrom } from './blockers'

// What blocks a reschedule, pure (plan §5, spec *Blockers*, plan question 1): the order shown and
// the staff wording. The schedule function's own refusal gives nothing left, only fees left and
// the deposit unpaid.

const ID = (n: number) => `01936f1e-8b2a-7c3d-9e4f-${String(n).padStart(12, '0')}`

const money = (o: Partial<SubscriptionMoney> = {}): SubscriptionMoney => ({
  subscriptionId: ID(0),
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

const line = (n: number, o: Partial<RescheduleLine> = {}): RescheduleLine => ({
  id: ID(n),
  position: n,
  kind: 'instalment',
  instalmentNumber: n,
  chargeId: null,
  chargeDue: null,
  label: `Instalment ${n}`,
  dueOn: '2027-01-14',
  amount: '2479167.00',
  paid: '0.00',
  ...o,
})

const deposit = (paid: string) =>
  line(0, {
    kind: 'deposit',
    instalmentNumber: null,
    label: 'Deposit',
    amount: '25500000.00',
    paid,
    position: 1,
  })

const fee = (paid: string) =>
  line(9, {
    kind: 'charge',
    instalmentNumber: null,
    chargeId: ID(99),
    chargeDue: 'with_last_instalment',
    label: 'Survey fee',
    amount: '250000.00',
    paid,
  })

const facts = (o: Partial<RescheduleBlockerFacts> = {}): RescheduleBlockerFacts => ({
  number: 98,
  status: 'active',
  money: money(),
  lines: [deposit('25500000.00'), line(2)],
  heldReceipt: null,
  waitingReversal: null,
  waitingEnd: null,
  waitingReschedule: null,
  ...o,
})

const reasons = (f: RescheduleBlockerFacts) => rescheduleBlockersFrom(f).map((b) => b.reason)
const first = (f: RescheduleBlockerFacts) => rescheduleBlockersFrom(f)[0]?.message

describe('rescheduleBlockersFrom', () => {
  it('lets an active sale with instalments to pay be rescheduled', () => {
    expect(rescheduleBlockersFrom(facts())).toEqual([])
  })

  it.each(['offered', 'completed', 'lapsed', 'cancelled', 'defaulted'] as const)(
    'refuses a %s sale, and nothing else about its rows',
    (status) => {
      expect(reasons(facts({ status, lines: [] }))).toEqual(['not_active'])
      expect(first(facts({ status }))).toBe("SUB-0098 isn't active any more.")
    },
  )

  it('refuses nothing left, only fees left, and the deposit unpaid, in their words', () => {
    const paid = line(2, { paid: '2479167.00' })
    expect(first(facts({ lines: [deposit('25500000.00'), paid] }))).toBe(
      'Nothing is left to pay on SUB-0098.',
    )
    expect(reasons(facts({ lines: [deposit('25500000.00'), paid, fee('100000.00')] }))).toEqual([
      'only_charges_left',
    ])
    expect(first(facts({ lines: [deposit('25500000.00'), paid, fee('0.00')] }))).toBe(
      "Only fees are left to pay on SUB-0098. There's nothing to spread over months.",
    )
    expect(first(facts({ lines: [deposit('25000000.00'), line(2)] }))).toBe(
      "The deposit isn't fully paid on SUB-0098. Record the deposit before rescheduling.",
    )
  })

  it('lists held cash, a reversal, an ending and a reschedule waiting, in order, with ids', () => {
    const b = rescheduleBlockersFrom(
      facts({
        money: money({ held: '6000000.00' }),
        heldReceipt: { id: 'r1', number: 40 },
        waitingReversal: { receiptId: 'r2', number: 41, requestId: 'q1' },
        waitingEnd: { requestId: 'q2', kind: 'defaulted' },
        waitingReschedule: 'q3',
      }),
    )
    expect(b.map((x) => [x.reason, x.receiptId, x.requestId])).toEqual([
      ['cash_held', 'r1', null],
      ['reversal_waiting', 'r2', 'q1'],
      ['end_waiting', null, 'q2'],
      ['reschedule_waiting', null, 'q3'],
    ])
    expect(b.map((x) => x.message)).toEqual([
      '₦6,000,000.00 is held for AML review on this sale (RCT-0040). Clear it or reverse it before rescheduling.',
      'RCT-0041 has a reversal waiting for approval. Decide it first.',
      'A default is waiting for approval on SUB-0098. Decide it first.',
      'A new schedule for SUB-0098 is already waiting for approval.',
    ])
  })

  it('names a cancellation waiting, and a receipt without a number', () => {
    const b = rescheduleBlockersFrom(
      facts({
        waitingReversal: { receiptId: 'r2', number: null, requestId: 'q1' },
        waitingEnd: { requestId: 'q2', kind: 'cancelled' },
      }),
    )
    expect(b.map((x) => x.message)).toEqual([
      'A receipt has a reversal waiting for approval. Decide it first.',
      'A cancellation is waiting for approval on SUB-0098. Decide it first.',
    ])
  })
})
