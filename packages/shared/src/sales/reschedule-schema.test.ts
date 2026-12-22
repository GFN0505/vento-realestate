import { describe, expect, it } from 'vitest'
import { addMonthsKeepDay } from '../payments/dates'
import { buildReschedule } from '../payments/reschedule'
import type { RescheduleLine } from '../payments/reschedule-schema'
import { requestRescheduleInput, startRescheduleInput } from './reschedule-schema'
import { RESCHEDULE_WORDS as W } from './reschedule-words'

const SUB = '01936f1e-8b2a-7c3d-9e4f-5a6b7c8d9e0f'

const base = {
  subscriptionId: SUB,
  expectedVersion: 2,
  expectedReceived: '42600000.00',
  months: 12,
  nextDueOn: '2027-02-01',
  reason: 'more_time',
  note: 'Bad quarter; can manage ₦2.5m a month',
  digest: '["instalment",6,null,null,"Instalment 6","2027-02-01","2450000.00","NGN"]',
}

describe('requestRescheduleInput', () => {
  it('accepts a full request', () => {
    expect(requestRescheduleInput.safeParse(base).success).toBe(true)
  })

  it('says why on each field the person can get wrong', () => {
    const issue = (v: object) =>
      requestRescheduleInput.safeParse({ ...base, ...v }).error?.issues[0]
    expect(issue({ months: 0 })?.message).toBe('Pick 1 to 60 months.')
    expect(issue({ months: 61 })?.message).toBe('Pick 1 to 60 months.')
    expect(issue({ note: '  ' })?.message).toBe('Say why, for the approvers.')
    expect(issue({ note: 'x'.repeat(501) })?.message).toBe('Keep it under 500 characters')
    expect(issue({ reason: 'waiver' })?.message).toBe('Choose a reason')
  })

  it('refuses unknown fields and an empty digest', () => {
    expect(requestRescheduleInput.safeParse({ ...base, interest: '1.00' }).success).toBe(false)
    expect(requestRescheduleInput.safeParse({ ...base, digest: '' }).success).toBe(false)
    expect(startRescheduleInput.safeParse({ subscriptionId: SUB, again: SUB }).success).toBe(true)
  })
})

const tunde = (): RescheduleLine[] => [
  line(0, 'deposit', null, '2026-04-01', '21600000.00', '21600000.00'),
  ...Array.from({ length: 12 }, (_, k) =>
    line(k + 1, 'instalment', k + 1, addMonthsKeepDay('2026-05-01', k), '4200000.00', k < 5),
  ),
]

function line(
  i: number,
  kind: RescheduleLine['kind'],
  n: number | null,
  dueOn: string,
  amount: string,
  paid: string | boolean,
): RescheduleLine {
  return {
    id: `row-${i}`,
    position: i + 1,
    kind,
    instalmentNumber: n,
    chargeId: null,
    chargeDue: null,
    label: n ? `Instalment ${n}` : 'Deposit',
    dueOn,
    amount,
    paid: typeof paid === 'string' ? paid : paid ? amount : '0.00',
  }
}

const totals = (l: RescheduleLine[], months: number, next: string, today: string) => {
  const t = buildReschedule({
    lines: l,
    currency: 'NGN',
    ngnRate: null,
    months,
    nextDueOn: next,
    today,
  }).totals
  if (!t) throw new Error('no totals')
  return t
}

describe('RESCHEDULE_WORDS from the worked numbers', () => {
  it('reads Tunde’s summary and what moves', () => {
    const t = totals(tunde(), 12, '2027-02-01', '2026-12-20')
    expect(W.summary(t, 'NGN').join(' · ')).toBe(
      'Monthly ₦4,200,000.00 → ₦2,450,000.00 · Ends 1 Apr 2027 → 1 Jan 2028 · Balance stays ₦29,400,000.00',
    )
    expect(W.stays(t, 'NGN')).toEqual([
      'Paid rows stay as they are · ₦42,600,000.00 paid',
      '₦12,600,000.00 overdue since 1 Oct 2026 moves into the new schedule.',
    ])
  })

  it('reads Adaeze’s part row and a fee moving to the new last date', () => {
    const l = [
      line(0, 'deposit', null, '2026-12-14', '25500000.00', true),
      ...Array.from({ length: 24 }, (_, k) =>
        line(k + 1, 'instalment', k + 1, addMonthsKeepDay('2027-01-14', k), '2479167.00', k < 2),
      ),
    ]
    const third = l[3]
    if (third) third.paid = '1000000.00'
    const t = totals(l, 30, '2027-04-14', '2027-03-20')
    expect(W.summary(t, 'NGN').slice(0, 2)).toEqual([
      'Monthly ₦2,479,167.00 → ₦1,784,723.00',
      'Ends 14 Dec 2028 → 14 Sep 2029',
    ])
    expect(W.stays(t, 'NGN')).toContain(
      'Instalment 3: ₦1,000,000.00 paid stays; ₦1,479,167.00 joins the balance.',
    )
    const survey = { label: 'Survey fee', amount: '250000.00', dueOn: '2028-01-01' }
    expect(W.chargeMoves({ ...survey, with: 'with_last_instalment' }, 'NGN')).toBe(
      'Survey fee ₦250,000.00 moves to 1 Jan 2028, with the last instalment.',
    )
  })

  it('shows Chidi’s pounds with the naira in whole units at the sale’s rate', () => {
    expect(`${W.approx('4268880.00')} ${W.atRate('1960.000000', 'GBP', 'cbn_official')}`).toBe(
      '≈ ₦4,268,880 at ₦1,960/£, CBN',
    )
    expect(W.approx('4264960.00')).toBe('≈ ₦4,264,960')
    expect(W.balanceWithNaira('19600.00', 'GBP', '38416000.00')).toBe('£19,600.00 ≈ ₦38,416,000')
    const t = { balance: '19600.00', months: 9, regular: '2178.00', firstDueOn: '2027-06-14' }
    expect(W.email.intro('Chidi', t, 'GBP', 'B-02', 'Parkview Residences')).toBe(
      'Hello Chidi, as agreed, your balance of £19,600.00 for Unit B-02, Parkview Residences is now 9 monthly payments of £2,178.00 from 14 Jun 2027.',
    )
    expect(W.email.lastPayment('2176.00', 'GBP', '2028-02-14')).toBe(
      'The last payment is £2,176.00 on 14 Feb 2028.',
    )
  })
})

describe('RESCHEDULE_WORDS sentences', () => {
  it('says each blocker as the spec does', () => {
    const b = W.blockers
    expect(b.onlyChargesLeft('SUB-0098')).toBe(
      "Only fees are left to pay on SUB-0098. There's nothing to spread over months.",
    )
    expect(b.cashHeld('6000000.00', 'NGN', 'RCT-0040')).toBe(
      '₦6,000,000.00 is held for AML review on this sale (RCT-0040). Clear it or reverse it before rescheduling.',
    )
    expect(b.endWaiting('defaulted', 'SUB-0098')).toBe(
      'A default is waiting for approval on SUB-0098. Decide it first.',
    )
    expect(W.endingBlocked('SUB-0098')).toBe(
      'A new schedule is waiting for approval on SUB-0098. Decide it first.',
    )
  })

  it('says one month and one instalment in the singular', () => {
    expect(W.header('Tunde Bakare', 'Lekki Pearl C-09', 1, '72000000.00', 'NGN')).toBe(
      'Tunde Bakare · Lekki Pearl C-09 · 1 month · ₦72,000,000.00',
    )
    expect(W.card.header(1, '2026-12-20')).toBe('Payment plan · 1 month · rescheduled 20 Dec 2026')
    expect(W.card.version(2, 1, '2027-02-01', '2027-03-22')).toBe(
      'Version 2 · 1 monthly instalment from 1 Feb 2027 · replaced 22 Mar 2027',
    )
    expect(W.activity.rescheduled(1, '2027-02-01', ['Aisha Bello'])).toBe(
      'Payment plan rescheduled · 1 month from 1 Feb 2027 · approved by Aisha Bello',
    )
  })

  it('says the plan’s added lines', () => {
    expect(W.blockers.notActive('SUB-0098')).toBe("SUB-0098 isn't active any more.")
    expect(W.expired.versionChanged).toBe('The schedule changed after this was asked. Ask again.')
    expect(W.toasts.notEmailed('Tunde')).toBe(
      'New schedule approved · not emailed to Tunde. Email the statement from the sale.',
    )
    expect('noApprover' in W.refusals).toBe(false)
  })

  it('counts earlier reschedules and names approvers', () => {
    expect(W.before(0, null)).toBeNull()
    expect(W.before(1, '2026-12-20')).toBe('Rescheduled once before, on 20 Dec 2026.')
    expect(W.beforeFact(0, null)).toBe('Rescheduled before: never')
    expect(W.card.version(1, 12, '2026-05-01', '2026-12-20')).toBe(
      'Version 1 · 12 monthly instalments from 1 May 2026 · replaced 20 Dec 2026',
    )
    expect(W.activity.rescheduled(12, '2027-02-01', ['Aisha Bello'])).toBe(
      'Payment plan rescheduled · 12 months from 1 Feb 2027 · approved by Aisha Bello',
    )
    expect(W.approval.overdue('12600000.00', 'NGN', 80)).toBe(
      'Overdue now ₦12,600,000.00 · 80 days · cleared by this',
    )
    expect(W.notifications.asks('Grace Umeh', 'SUB-0098', '29400000.00')).toBe(
      'Grace Umeh asks to reschedule SUB-0098 · ₦29,400,000.00',
    )
  })
})
