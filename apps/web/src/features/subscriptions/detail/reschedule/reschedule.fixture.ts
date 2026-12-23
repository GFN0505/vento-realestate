import { addMonthsKeepDay, Decimal, type RescheduleLine, type RescheduleStart } from '@vento/shared'

const uid = (n: number) => `01936f1e-8b2a-7c3d-9e4f-${String(n).padStart(12, '0')}`

/** `n` monthly instalments from `first`, the first `paidThrough` of them paid. */
function instalments(n: number, first: string, amount: string, paidThrough: number, from = 2) {
  return Array.from(
    { length: n },
    (_, k): RescheduleLine => ({
      id: uid(from + k),
      position: from + k,
      kind: 'instalment',
      instalmentNumber: k + 1,
      chargeId: null,
      chargeDue: null,
      label: `Instalment ${k + 1}`,
      dueOn: addMonthsKeepDay(first, k),
      amount,
      paid: k < paidThrough ? amount : '0.00',
    }),
  )
}

const deposit = (dueOn: string, amount: string): RescheduleLine => ({
  id: uid(1),
  position: 1,
  kind: 'deposit',
  instalmentNumber: null,
  chargeId: null,
  chargeDue: null,
  label: 'Deposit',
  dueOn,
  amount,
  paid: amount,
})

/**
 * Tunde Bakare's SUB-0098 on Lekki Pearl C-09 as `reschedules.start` gives it on 20 Dec 2026
 * (spec *Acceptance criteria*): deposit and instalments 1–5 paid, 6–8 overdue, ₦29,400,000.00 left.
 */
export function tundeStart(patch: Partial<RescheduleStart> = {}): RescheduleStart {
  return {
    subscription: {
      id: '01900000-0000-7000-8000-0000000000a9',
      number: 98,
      buyerName: 'Tunde Bakare',
      unitNumber: 'C-09',
      projectName: 'Lekki Pearl',
      planMonths: 12,
      contractTotal: '72000000.00',
      version: 7,
    },
    currency: 'NGN',
    rate: null,
    today: '2026-12-20',
    received: '42600000.00',
    balance: '29400000.00',
    credit: '0.00',
    lines: [
      deposit('2026-04-01', '21600000.00'),
      ...instalments(12, '2026-05-01', '4200000.00', 5),
    ],
    defaults: { months: 7, nextDueOn: '2027-01-01', reason: 'more_time' },
    again: null,
    before: { count: 0, lastOn: null },
    blockers: [],
    ...patch,
  }
}

/** Chidi Eze's GBP sale at ₦1,960/£ (CBN): deposit and 1–4 paid, £19,600.00 left. */
export function chidiStart(): RescheduleStart {
  return tundeStart({
    currency: 'GBP',
    rate: { rate: '1960.000000', source: 'cbn_official', date: '2026-12-01' },
    today: '2027-05-20',
    received: '22400.00',
    balance: '19600.00',
    lines: [deposit('2026-12-14', '12600.00'), ...instalments(12, '2027-01-14', '2450.00', 4)],
    defaults: { months: 8, nextDueOn: '2027-06-14', reason: 'more_time' },
  })
}

/** A plan of `months` unpaid instalments, for the 60-row timing check. */
export function longStart(months: number): RescheduleStart {
  return tundeStart({
    lines: [
      deposit('2026-04-01', '21600000.00'),
      ...instalments(months, '2027-01-01', '490000.00', 0),
    ],
    balance: new Decimal('490000.00').times(months).toFixed(2),
    received: '21600000.00',
  })
}
