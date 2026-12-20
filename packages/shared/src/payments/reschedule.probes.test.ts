import { describe, expect, it } from 'vitest'
import { addMonthsKeepDay } from './dates'
import { buildReschedule, rescheduleDigest } from './reschedule'
import { type RescheduleLine, rescheduleLine } from './reschedule-schema'

// Edge-case probes beyond the worked numbers: holes, paid-ahead rows, last row part-paid,
// charges partly paid, month-end dates, tiny spreads, and the digest per field.

const uid = (n: number) => `01936f1e-8b2a-7c3d-9e4f-${String(n).padStart(12, '0')}`
const FEE = uid(900)
const SURVEY = uid(901)
type Spec = Partial<RescheduleLine> & Pick<RescheduleLine, 'kind' | 'dueOn' | 'amount'>
const lines = (specs: Spec[]): RescheduleLine[] =>
  specs.map((s, i) =>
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
const deposit: Spec = { kind: 'deposit', dueOn: '2026-04-01', amount: '1000.00', paid: '1000.00' }
const inst = (n: number, amount = '1000.00', paid = '0.00'): Spec => ({
  kind: 'instalment',
  instalmentNumber: n,
  dueOn: addMonthsKeepDay('2026-05-01', n - 1),
  amount,
  paid,
})
const TODAY = '2026-12-20'
const run = (
  l: RescheduleLine[],
  months: number,
  nextDueOn: string,
  extra: { currency?: 'NGN' | 'GBP'; ngnRate?: string | null; today?: string } = {},
) =>
  buildReschedule({
    lines: l,
    currency: extra.currency ?? 'NGN',
    ngnRate: extra.ngnRate ?? null,
    months,
    nextDueOn,
    today: extra.today ?? TODAY,
  })
const sumOf = (a: string[]) => a.reduce((s, x) => s + BigInt(x.replace('.', '')), 0n)

describe('buildReschedule probes: holes and paid-ahead rows', () => {
  it('keeps a paid-ahead instalment 9 and numbers the new rows after it', () => {
    const l = lines([
      deposit,
      inst(1, '1000.00', '1000.00'),
      inst(2),
      inst(3),
      inst(4, '1000.00', '1000.00'),
    ])
    const r = run(l, 2, '2027-01-01')
    expect(r.rows.map((x) => x.label)).toEqual(['Instalment 5', 'Instalment 6'])
    expect(r.totals?.balance).toBe('2000.00')
    expect(r.totals?.paidKept).toBe('3000.00')
  })

  it('part-pays a hole row and keeps the later paid row', () => {
    const l = lines([deposit, inst(1), inst(2, '1000.00', '400.00'), inst(3, '1000.00', '1000.00')])
    const r = run(l, 3, '2027-01-01')
    expect(r.rows[0]).toMatchObject({ label: 'Instalment 2', amount: '400.00', part: true })
    expect(r.rows.filter((x) => !x.part).map((x) => x.instalmentNumber)).toEqual([4, 5, 6])
    expect(sumOf(r.rows.filter((x) => !x.part).map((x) => x.amount))).toBe(sumOf(['1600.00']))
  })

  it('numbers on from a part-paid last instalment', () => {
    const l = lines([deposit, inst(1, '1000.00', '1000.00'), inst(2, '1000.00', '250.00')])
    const r = run(l, 2, '2027-01-01')
    expect(r.rows.map((x) => `${x.label}|${x.amount}|${x.part}`)).toEqual([
      'Instalment 2|250.00|true',
      'Instalment 3|375.00|false',
      'Instalment 4|375.00|false',
    ])
    expect(r.totals?.oldEndsOn).toBe('2026-06-01')
  })

  it('treats a row due today as not overdue', () => {
    const l = lines([deposit, { ...inst(1), dueOn: TODAY }, { ...inst(2), dueOn: '2026-12-19' }])
    expect(run(l, 1, '2027-01-01').totals?.overdueMoving).toEqual({
      amount: '1000.00',
      since: '2026-12-19',
    })
  })
})

describe('buildReschedule probes: charges partly paid', () => {
  const charge = (
    id: string,
    due: 'with_deposit' | 'with_last_instalment',
    paid: string,
  ): Spec => ({
    kind: 'charge',
    chargeId: id,
    chargeDue: due,
    label: id === FEE ? 'Legal fee' : 'Survey fee',
    dueOn: '2026-04-01',
    amount: '500.00',
    paid,
  })
  it('splits both due types: paid stays, rests move to their dates', () => {
    const l = lines([
      deposit,
      charge(FEE, 'with_deposit', '100.00'),
      charge(SURVEY, 'with_last_instalment', '200.00'),
      inst(1, '1000.00', '1000.00'),
      inst(2),
    ])
    const r = run(l, 3, '2027-01-31')
    const brief = r.rows.map((x) => `${x.label}|${x.dueOn}|${x.amount}|${x.part}`)
    expect(brief).toEqual([
      'Legal fee|2026-04-01|100.00|true',
      'Survey fee|2026-04-01|200.00|true',
      'Legal fee|2027-01-31|400.00|false',
      'Instalment 2|2027-01-31|334.00|false',
      'Instalment 3|2027-02-28|334.00|false',
      'Instalment 4|2027-03-31|332.00|false',
      'Survey fee|2027-03-31|300.00|false',
    ])
    expect(r.totals?.spread).toBe('1000.00')
    expect(r.totals?.balance).toBe('1700.00')
  })
})

describe('buildReschedule probes: dates and rounding', () => {
  const base = () => lines([deposit, inst(1), inst(2), inst(3)])
  it.each([
    ['2027-01-29', ['2027-01-29', '2027-02-28', '2027-03-29']],
    ['2027-01-30', ['2027-01-30', '2027-02-28', '2027-03-30']],
    ['2027-01-31', ['2027-01-31', '2027-02-28', '2027-03-31']],
    ['2028-01-31', ['2028-01-31', '2028-02-29', '2028-03-31']],
    ['2028-01-30', ['2028-01-30', '2028-02-29', '2028-03-30']],
  ])('keeps the day from %s', (start, expected) => {
    const r = run(base(), 3, start, {
      today: start.slice(0, 4) === '2028' ? '2027-12-31' : '2026-12-31',
    })
    expect(r.errors).toEqual([])
    expect(r.rows.map((x) => x.dueOn)).toEqual(expected)
  })

  it('allows the last day of the window when today is 29 Feb', () => {
    const r = run(base(), 1, '2029-02-28', { today: '2028-02-29' })
    expect(r.errors).toEqual([])
    expect(run(base(), 1, '2029-03-01', { today: '2028-02-29' }).errors[0]?.field).toBe('nextDueOn')
  })

  it('builds 60 months from a spread that barely fits, and refuses one pound less', () => {
    const fits = lines([deposit, inst(1, '119.00')])
    const r = run(fits, 60, '2027-01-01')
    expect(r.errors).toEqual([])
    expect(r.rows.slice(0, -1).every((x) => x.amount === '2.00')).toBe(true)
    expect(r.rows.at(-1)?.amount).toBe('1.00')
    const small = lines([deposit, inst(1, '118.00')])
    expect(run(small, 60, '2027-01-01').errors[0]?.field).toBe('months')
  })

  it('rounds GBP up to the whole pound and shows the naira at half up', () => {
    const l = lines([deposit, inst(1, '1000.01')])
    const r = run(l, 3, '2027-01-01', { currency: 'GBP', ngnRate: '1960.125' })
    expect(r.rows.map((x) => x.amount)).toEqual(['334.00', '334.00', '332.01'])
    expect(r.rows[0]?.amountNgn).toBe('654681.75')
    expect(r.rows[0]?.currency).toBe('GBP')
    expect(r.totals?.regular).toBe('334.00')
  })

  it('does not carry a naira column when the GBP sale has no rate', () => {
    const r = run(lines([deposit, inst(1)]), 2, '2027-01-01', { currency: 'GBP', ngnRate: null })
    expect(r.rows.every((x) => x.amountNgn === null)).toBe(true)
  })
})

describe('rescheduleDigest probes: any single field changes it', () => {
  const built = () => run(lines([deposit, inst(1), inst(2)]), 2, '2027-01-01')
  const fields = {
    kind: 'charge',
    instalmentNumber: 99,
    chargeId: SURVEY,
    splitFromRowId: uid(77),
    label: 'Other',
    dueOn: '2027-01-02',
    amount: '1.00',
    currency: 'GBP',
  } as const
  it.each(Object.entries(fields))('changes when %s changes', (key, value) => {
    const a = built()
    const changed = a.rows.map((x, i) => (i === 1 ? { ...x, [key]: value } : x))
    expect(rescheduleDigest(changed)).not.toBe(a.digest)
  })
  it('changes when a row is dropped or reordered', () => {
    const a = built()
    expect(rescheduleDigest(a.rows.slice(1))).not.toBe(a.digest)
    expect(rescheduleDigest([...a.rows].reverse())).not.toBe(a.digest)
  })
})
