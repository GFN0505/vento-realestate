import { describe, expect, it } from 'vitest'
import { addMonthsKeepDay } from './dates'
import { buildReschedule, rescheduleDefaults, rescheduleDigest } from './reschedule'
import { type RescheduleLine, rescheduleLine } from './reschedule-schema'

// The spec's worked numbers (reschedule-a-payment-plan.md *Acceptance criteria*) and rules, to the
// kobo and penny. Lines are the sale's live rows with what is counted as paid on each.

const uid = (n: number) => `01936f1e-8b2a-7c3d-9e4f-${String(n).padStart(12, '0')}`
const FEE = uid(900)
const SURVEY = uid(901)

type Spec = Partial<RescheduleLine> & Pick<RescheduleLine, 'kind' | 'dueOn' | 'amount'>
function lines(specs: Spec[]): RescheduleLine[] {
  return specs.map((s, i) =>
    rescheduleLine.parse({
      id: uid(i + 1),
      position: i + 1,
      instalmentNumber: null,
      chargeId: null,
      chargeDue: null,
      label: s.kind === 'deposit' ? 'Deposit' : `Instalment ${s.instalmentNumber}`,
      paid: '0.00',
      ...s,
    }),
  )
}

function instalments(n: number, first: string, amount: string, paidThrough: number, last = amount) {
  return Array.from({ length: n }, (_, k): Spec => {
    const amt = k === n - 1 ? last : amount
    return {
      kind: 'instalment',
      instalmentNumber: k + 1,
      dueOn: addMonthsKeepDay(first, k),
      amount: amt,
      paid: k < paidThrough ? amt : '0.00',
    }
  })
}

/** Tunde Bakare, Lekki Pearl C-09: deposit and 1–5 paid, 6–8 overdue on 20 Dec 2026. */
const tunde = (extra: Spec[] = []) =>
  lines([
    { kind: 'deposit', dueOn: '2026-04-01', amount: '21600000.00', paid: '21600000.00' },
    ...instalments(12, '2026-05-01', '4200000.00', 5),
    ...extra,
  ])
const TUNDE_TODAY = '2026-12-20'

/** Adaeze Okonkwo, Victoria Gardens A-14: ₦1,000,000.00 paid on instalment 3, 20 Mar 2027. */
const adaeze = () => {
  const rows = [
    { kind: 'deposit', dueOn: '2026-12-14', amount: '25500000.00', paid: '25500000.00' },
    {
      kind: 'charge',
      chargeId: FEE,
      chargeDue: 'with_deposit',
      label: 'Legal fee',
      dueOn: '2026-12-14',
      amount: '4250000.00',
      paid: '4250000.00',
    },
    ...instalments(24, '2027-01-14', '2479167.00', 2, '2479159.00'),
  ] satisfies Spec[]
  const third = rows[4]
  if (third) third.paid = '1000000.00'
  return lines(rows)
}

/** Chidi Eze, Parkview B-02 (GBP): deposit and 1–4 paid, 5 overdue on 20 May 2027. */
const chidi = () =>
  lines([
    { kind: 'deposit', dueOn: '2026-12-14', amount: '12600.00', paid: '12600.00' },
    ...instalments(12, '2027-01-14', '2450.00', 4),
  ])

const ngn = (l: RescheduleLine[], months: number, nextDueOn: string, today = TUNDE_TODAY) =>
  buildReschedule({ lines: l, currency: 'NGN', ngnRate: null, months, nextDueOn, today })

const brief = (r: ReturnType<typeof ngn>) =>
  r.rows.map((x) => `${x.label}|${x.dueOn}|${x.amount}${x.part ? '|part' : ''}`)

describe('buildReschedule: worked numbers', () => {
  it('spreads Tunde’s ₦29,400,000.00 as instalments 6–17 of ₦2,450,000.00', () => {
    const r = ngn(tunde(), 12, '2027-02-01')
    expect(r.errors).toEqual([])
    expect(r.rows.map((x) => x.instalmentNumber)).toEqual([
      6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17,
    ])
    expect(new Set(r.rows.map((x) => x.amount))).toEqual(new Set(['2450000.00']))
    expect([r.rows[0]?.dueOn, r.rows.at(-1)?.dueOn]).toEqual(['2027-02-01', '2028-01-01'])
    expect(r.totals).toMatchObject({
      balance: '29400000.00',
      balanceNgn: '29400000.00',
      spread: '29400000.00',
      carried: '0.00',
      paidKept: '42600000.00',
      startNumber: 6,
      regular: '2450000.00',
      last: '2450000.00',
      oldMonthly: '4200000.00',
      oldEndsOn: '2027-04-01',
      lastDueOn: '2028-01-01',
      overdueMoving: { amount: '12600000.00', since: '2026-10-01' },
      partRows: [],
      movedCharges: [],
    })
  })

  it('splits Adaeze’s part-paid instalment 3 and spreads ₦53,541,666.00 over 30 months', () => {
    const l = adaeze()
    const r = ngn(l, 30, '2027-04-14', '2027-03-20')
    expect(brief(r).slice(0, 2)).toEqual([
      'Instalment 3|2027-03-14|1000000.00|part',
      'Instalment 4|2027-04-14|1784723.00',
    ])
    expect(brief(r).at(-1)).toBe('Instalment 33|2029-09-14|1784699.00')
    expect(r.rows).toHaveLength(31)
    expect(r.rows[0]).toMatchObject({ splitFromRowId: l[4]?.id, kind: 'instalment' })
    expect(r.rows.slice(1, -1).every((x) => x.amount === '1784723.00')).toBe(true)
    const fresh = r.rows.filter((x) => !x.part).map((x) => x.amount)
    expect(sum(fresh)).toBe(5354166600n)
    const kept = l.filter((x) => x.paid === x.amount).map((x) => x.amount)
    expect(sum([...kept, ...r.rows.map((x) => x.amount)])).toBe(8925000000n)
    expect(r.totals).toMatchObject({
      balance: '53541666.00',
      paidKept: '35708334.00',
      startNumber: 4,
      oldMonthly: '2479167.00',
      oldEndsOn: '2028-12-14',
      overdueMoving: { amount: '1479167.00', since: '2027-03-14' },
      partRows: [{ label: 'Instalment 3', paid: '1000000.00', rest: '1479167.00' }],
    })
  })

  it('rounds Chidi’s £19,600.00 to whole pounds with the naira at the sale’s rate', () => {
    const r = buildReschedule({
      lines: chidi(),
      currency: 'GBP',
      ngnRate: '1960.000000',
      months: 9,
      nextDueOn: '2027-06-14',
      today: '2027-05-20',
    })
    expect(r.rows.map((x) => [x.instalmentNumber, x.amount, x.amountNgn])).toEqual([
      ...[5, 6, 7, 8, 9, 10, 11, 12].map((n) => [n, '2178.00', '4268880.00']),
      [13, '2176.00', '4264960.00'],
    ])
    expect(r.rows.at(-1)?.dueOn).toBe('2028-02-14')
    expect(r.rows.every((x) => x.currency === 'GBP')).toBe(true)
    expect(r.totals).toMatchObject({ balance: '19600.00', balanceNgn: '38416000.00' })
  })

  it('leaves the naira column empty for a foreign plan without a rate', () => {
    const r = buildReschedule({
      lines: chidi(),
      currency: 'GBP',
      ngnRate: null,
      months: 9,
      nextDueOn: '2027-06-14',
      today: '2027-05-20',
    })
    expect(r.rows.every((x) => x.amountNgn === null)).toBe(true)
    expect(r.totals?.balanceNgn).toBeNull()
  })
})

describe('rescheduleDefaults', () => {
  it('starts Tunde at 7 months from 1 Jan 2027', () => {
    expect(rescheduleDefaults(tunde(), TUNDE_TODAY)).toEqual({ months: 7, nextDueOn: '2027-01-01' })
  })

  it('counts a part-paid instalment and keeps a month-end plan day', () => {
    expect(rescheduleDefaults(adaeze(), '2027-03-20')).toEqual({
      months: 22,
      nextDueOn: '2027-04-14',
    })
    const monthEnd = lines([
      { kind: 'deposit', dueOn: '2026-12-31', amount: '100.00', paid: '100.00' },
      ...instalments(6, '2027-01-31', '100.00', 0),
    ])
    expect(rescheduleDefaults(monthEnd, '2027-02-10').nextDueOn).toBe('2027-02-28')
    expect(rescheduleDefaults(monthEnd, '2027-02-28').nextDueOn).toBe('2027-03-31')
  })
})

describe('buildReschedule: rules', () => {
  it.each([0, 61, 2.5])('refuses %s months', (months) => {
    expect(ngn(tunde(), months, '2027-02-01').errors).toEqual([
      { field: 'months', code: 'months', message: 'Pick 1 to 60 months.' },
    ])
  })

  it('takes a next due date from today to 12 months on', () => {
    const on = (d: string) => ngn(tunde(), 12, d).errors
    expect(on('2026-12-19')).toEqual([
      { field: 'nextDueOn', code: 'next_due_on', message: 'Pick today or a later date.' },
    ])
    expect(on('2026-12-20')).toEqual([])
    expect(on('2027-12-20')).toEqual([])
    expect(on('2027-12-21')).toEqual([
      { field: 'nextDueOn', code: 'next_due_on', message: 'Pick a date by 20 Dec 2027.' },
    ])
    expect(on('2027-02-30')).toEqual([
      { field: 'nextDueOn', code: 'next_due_on', message: 'Enter a valid date' },
    ])
  })

  it('reports both field errors at once, with no rows', () => {
    const r = ngn(tunde(), 0, '2026-01-01')
    expect(r.errors.map((e) => e.field)).toEqual(['months', 'nextDueOn'])
    expect([r.rows, r.totals, r.digest]).toEqual([[], null, ''])
  })

  it('keeps the day from 31 Jan: 28 Feb, 31 Mar, 30 Apr', () => {
    const r = ngn(tunde(), 4, '2027-01-31')
    expect(r.rows.map((x) => x.dueOn)).toEqual([
      '2027-01-31',
      '2027-02-28',
      '2027-03-31',
      '2027-04-30',
    ])
  })

  it('refuses instalments too small to round', () => {
    const tiny = lines([
      { kind: 'deposit', dueOn: '2026-12-01', amount: '90.00', paid: '90.00' },
      ...instalments(1, '2027-01-01', '10.00', 0),
    ])
    expect(ngn(tiny, 40, '2027-01-01').errors).toEqual([
      {
        field: 'months',
        code: 'too_small',
        message: '40 instalments are too small to round. Use fewer months.',
      },
    ])
    expect(ngn(tiny, 10, '2027-01-01').errors).toEqual([])
  })

  it('gives one month the whole spread, kobo and all', () => {
    const l = tunde()
    const first = l[6]
    if (first) first.paid = '0.01'
    const r = ngn(l, 1, '2027-02-01')
    expect(brief(r)).toEqual([
      'Instalment 6|2026-10-01|0.01|part',
      'Instalment 7|2027-02-01|29399999.99',
    ])
    expect(r.totals).toMatchObject({ regular: '29399999.99', last: '29399999.99' })
  })
})

describe('buildReschedule: charges', () => {
  const fee = (paid: string): Spec => ({
    kind: 'charge',
    chargeId: FEE,
    chargeDue: 'with_deposit',
    label: 'Legal fee',
    dueOn: '2026-04-01',
    amount: '500000.00',
    paid,
  })
  const survey: Spec = {
    kind: 'charge',
    chargeId: SURVEY,
    chargeDue: 'with_last_instalment',
    label: 'Survey fee',
    dueOn: '2027-04-01',
    amount: '250000.00',
  }

  it('moves an unpaid with-deposit charge to the next due date, outside the monthly', () => {
    const r = ngn(tunde([fee('0.00')]), 12, '2027-02-01')
    expect(brief(r)[0]).toBe('Legal fee|2027-02-01|500000.00')
    expect(r.rows[0]).toMatchObject({ kind: 'charge', chargeId: FEE, splitFromRowId: null })
    expect(r.rows[1]?.label).toBe('Instalment 6')
    expect(r.totals).toMatchObject({
      balance: '29900000.00',
      carried: '500000.00',
      spread: '29400000.00',
      regular: '2450000.00',
      movedCharges: [
        { label: 'Legal fee', amount: '500000.00', dueOn: '2027-02-01', with: 'with_deposit' },
      ],
    })
  })

  it('moves a with-last charge to the new last date, after the instalments', () => {
    const r = ngn(tunde([survey]), 12, '2027-02-01')
    expect(brief(r).at(-1)).toBe('Survey fee|2028-01-01|250000.00')
    expect(r.totals?.movedCharges).toEqual([
      {
        label: 'Survey fee',
        amount: '250000.00',
        dueOn: '2028-01-01',
        with: 'with_last_instalment',
      },
    ])
  })

  it('splits a part-paid charge: its paid part stays, its rest is re-dated', () => {
    const l = tunde([fee('100000.00')])
    const r = ngn(l, 12, '2027-02-01')
    expect(brief(r).slice(0, 3)).toEqual([
      'Legal fee|2026-04-01|100000.00|part',
      'Legal fee|2027-02-01|400000.00',
      'Instalment 6|2027-02-01|2450000.00',
    ])
    expect(r.rows[0]).toMatchObject({ chargeId: FEE, splitFromRowId: l.at(-1)?.id })
    expect(r.totals?.partRows).toEqual([
      { label: 'Legal fee', paid: '100000.00', rest: '400000.00' },
    ])
  })

  it('refuses when only fees are left, and says why rather than a field', () => {
    const l = lines([
      { kind: 'deposit', dueOn: '2026-04-01', amount: '21600000.00', paid: '21600000.00' },
      ...instalments(12, '2026-05-01', '4200000.00', 12),
      survey,
    ])
    expect(ngn(l, 12, '2027-02-01')).toEqual({
      rows: [],
      totals: null,
      errors: [],
      refusal: 'only_charges_left',
      digest: '',
    })
  })

  it('refuses when nothing is left, or the deposit is unpaid', () => {
    const paid = lines([
      { kind: 'deposit', dueOn: '2026-04-01', amount: '100.00', paid: '100.00' },
      ...instalments(2, '2026-05-01', '50.00', 2),
    ])
    expect(ngn(paid, 3, '2027-02-01').refusal).toBe('nothing_left')
    const owing = lines([
      { kind: 'deposit', dueOn: '2026-04-01', amount: '100.00', paid: '40.00' },
      ...instalments(2, '2026-05-01', '50.00', 0),
    ])
    expect(ngn(owing, 3, '2027-02-01').refusal).toBe('deposit_unpaid')
  })
})

describe('rescheduleDigest', () => {
  it('is the same for the same inputs and changes when any row does', () => {
    const a = ngn(tunde(), 12, '2027-02-01')
    expect(ngn(tunde(), 12, '2027-02-01').digest).toBe(a.digest)
    expect(a.digest).toBe(rescheduleDigest(a.rows))
    expect(ngn(tunde(), 11, '2027-02-01').digest).not.toBe(a.digest)
    expect(ngn(tunde(), 12, '2027-02-02').digest).not.toBe(a.digest)
    const relabelled = a.rows.map((x, i) => (i === 3 ? { ...x, label: 'Instalment 9|' } : x))
    expect(rescheduleDigest(relabelled)).not.toBe(a.digest)
  })
})

function sum(amounts: readonly string[]): bigint {
  return amounts.reduce((s, a) => s + BigInt(a.replace('.', '')), 0n)
}
