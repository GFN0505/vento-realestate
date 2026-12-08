import { describe, expect, it } from 'vitest'
import { buildSchedule, instalmentsLine, PAID_IN_FULL, scheduleDigest } from './schedule'
import { type ScheduleInput, scheduleInput, withinScheduleWindow } from './schedule-schema'

// The spec's worked examples (golden thread) and each rule of *The schedule*, exact to the kobo.

const adaeze: ScheduleInput = {
  contractPrice: '85000000',
  currency: 'NGN',
  depositMinPercent: '30',
  maxMonths: 24,
  deposit: { by: 'percent', percent: '30' },
  months: 24,
  depositDueOn: '2026-12-14',
  charges: [{ label: 'Legal fee', amount: '4250000', due: 'with_deposit' }],
}

const run = (input: ScheduleInput) => buildSchedule(scheduleInput.parse(input))
const firstError = (input: ScheduleInput) => run(input).errors[0]

describe('buildSchedule: the golden thread', () => {
  it('gives Adaeze 23 instalments of ₦2,479,167.00 and a last of ₦2,479,159.00', () => {
    const { rows, totals, errors } = run(adaeze)
    expect(errors).toEqual([])
    expect(rows).toHaveLength(26)
    expect(rows.slice(0, 2).map((r) => [r.label, r.dueOn, r.amount])).toEqual([
      ['Deposit', '2026-12-14', '25500000.00'],
      ['Legal fee', '2026-12-14', '4250000.00'],
    ])
    const instalments = rows.filter((r) => r.kind === 'instalment')
    expect(instalments.slice(0, 23).every((r) => r.amount === '2479167.00')).toBe(true)
    expect(instalments[0]).toMatchObject({ label: 'Instalment 1', dueOn: '2027-01-14' })
    expect(instalments[22]?.dueOn).toBe('2028-11-14')
    expect(instalments[23]).toMatchObject({ dueOn: '2028-12-14', amount: '2479159.00' })
    expect(totals).toMatchObject({
      contractPrice: '85000000.00',
      chargesTotal: '4250000.00',
      total: '89250000.00',
      totalNgn: '89250000.00',
      deposit: '25500000.00',
      depositPercent: '30.00',
      regularInstalment: '2479167.00',
      lastInstalment: '2479159.00',
      firstInstalmentOn: '2027-01-14',
      lastInstalmentOn: '2028-12-14',
    })
  })

  it('gives A-14 ₦59.5m over 24 months as 23 × ₦2,479,167 plus ₦2,479,159', () => {
    const { rows } = run({ ...adaeze, charges: [] })
    const remainder = rows.filter((r) => r.kind === 'instalment').map((r) => r.amount)
    expect(remainder.filter((a) => a === '2479167.00')).toHaveLength(23)
    expect(remainder.at(-1)).toBe('2479159.00')
  })

  it('gives Chidi twelve £2,450.00 instalments with no rounding, and ≈ ₦ beside each', () => {
    const { rows, totals } = run({
      contractPrice: '42000',
      currency: 'GBP',
      ngnRate: '1960',
      depositMinPercent: '30',
      maxMonths: 12,
      deposit: { by: 'percent', percent: '30' },
      months: 12,
      depositDueOn: '2026-12-14',
    })
    expect(rows[0]).toMatchObject({ amount: '12600.00', currency: 'GBP', amountNgn: '24696000.00' })
    const instalments = rows.filter((r) => r.kind === 'instalment')
    expect(new Set(instalments.map((r) => [r.amount, r.amountNgn].join()))).toEqual(
      new Set(['2450.00,4802000.00']),
    )
    expect(totals).toMatchObject({ total: '42000.00', totalNgn: '82320000.00' })
  })

  it('reads the plan step line from the totals', () => {
    const { totals } = run(adaeze)
    expect(totals && instalmentsLine(totals, 'NGN')).toBe(
      '24 × ₦2,479,167.00 from 14 Jan 2027 · last ₦2,479,159.00',
    )
  })
})

describe('buildSchedule: rules', () => {
  it('refuses a deposit below the minimum, naming it in money', () => {
    expect(firstError({ ...adaeze, deposit: { by: 'percent', percent: '29.99' } })).toEqual({
      field: 'deposit',
      message: 'Deposit must be at least 30% (₦25,500,000.00).',
    })
  })

  it('takes a deposit typed as an amount and shows its percentage', () => {
    const { totals } = run({ ...adaeze, deposit: { by: 'amount', amount: '30000000' } })
    expect(totals).toMatchObject({ deposit: '30000000.00', depositPercent: '35.29' })
  })

  it('refuses a deposit above the price', () => {
    expect(firstError({ ...adaeze, deposit: { by: 'percent', percent: '100.01' } })?.message).toBe(
      "The deposit can't be more than the price.",
    )
  })

  it('makes one Full payment row and the charges for a 100% deposit', () => {
    const { rows, totals } = run({
      ...adaeze,
      depositMinPercent: '100',
      maxMonths: 0,
      months: 0,
      deposit: { by: 'percent', percent: '100' },
      charges: [
        { label: 'Legal fee', amount: '4250000', due: 'with_deposit' },
        { label: 'Survey', amount: '500000', due: 'with_last_instalment' },
      ],
    })
    expect(rows.map((r) => [r.kind, r.label, r.dueOn])).toEqual([
      ['deposit', 'Full payment', '2026-12-14'],
      ['charge', 'Legal fee', '2026-12-14'],
      ['charge', 'Survey', '2026-12-14'],
    ])
    expect(totals).toMatchObject({ fullPayment: true, months: 0, total: '89750000.00' })
    expect(totals && instalmentsLine(totals, 'NGN')).toBe(PAID_IN_FULL)
  })

  it('puts charges due with the last instalment on its date, after it', () => {
    const { rows } = run({
      ...adaeze,
      months: 2,
      charges: [{ label: 'Service charge', amount: '1000000', due: 'with_last_instalment' }],
    })
    expect(rows.map((r) => [r.position, r.kind, r.dueOn, r.chargeIndex])).toEqual([
      [1, 'deposit', '2026-12-14', null],
      [2, 'instalment', '2027-01-14', null],
      [3, 'instalment', '2027-02-14', null],
      [4, 'charge', '2027-02-14', 0],
    ])
  })

  it('refuses more months than the plan allows, and none with a balance', () => {
    expect(firstError({ ...adaeze, months: 25 })?.message).toBe('Choose up to 24 months.')
    expect(firstError({ ...adaeze, months: 0 })?.message).toBe(
      'Choose how many months, from 1 to 24.',
    )
  })

  it('refuses a first instalment on or before the deposit date', () => {
    expect(firstError({ ...adaeze, firstInstalmentOn: '2026-12-14' })).toEqual({
      field: 'firstInstalmentOn',
      message: 'The first instalment must be after the deposit date, 14 Dec 2026.',
    })
  })

  it('takes a first instalment up to 12 months after the deposit date, no later', () => {
    expect(run({ ...adaeze, firstInstalmentOn: '2027-12-14' }).errors).toEqual([])
    expect(firstError({ ...adaeze, firstInstalmentOn: '2027-12-15' })?.message).toBe(
      'The first instalment must be within 12 months of the deposit date, by 14 Dec 2027.',
    )
  })

  it('refuses instalments too small to round, and takes them a month fewer', () => {
    const tiny = { ...adaeze, contractPrice: '100', depositMinPercent: '1', maxMonths: 120 }
    const at = (months: number) => run({ ...tiny, deposit: { by: 'amount', amount: '1' }, months })
    // ₦99 over 11: 10 × ₦9 and a last of ₦9. Over 12: ₦8.25 rounds up to ₦9, and 11 × ₦9
    // leaves ₦0 for the last, so it's refused.
    expect(at(11).errors).toEqual([])
    expect(at(12).errors[0]?.message).toBe(
      '12 instalments are too small to round. Use fewer months.',
    )
  })

  it('never moves a due date for a weekend or a public holiday', () => {
    // 1 Oct 2027 (Independence Day) is a Friday; 3 Oct 2027 a Sunday.
    const { rows } = run({ ...adaeze, depositDueOn: '2027-09-03', firstInstalmentOn: '2027-10-01' })
    expect(rows.find((r) => r.instalmentNumber === 1)?.dueOn).toBe('2027-10-01')
    const sunday = run({ ...adaeze, depositDueOn: '2027-09-03', firstInstalmentOn: '2027-10-03' })
    expect(sunday.rows.find((r) => r.instalmentNumber === 1)?.dueOn).toBe('2027-10-03')
  })

  it('keeps the first date’s day across month ends', () => {
    const { rows } = run({ ...adaeze, depositDueOn: '2027-01-10', firstInstalmentOn: '2027-01-31' })
    expect(
      rows
        .filter((r) => r.kind === 'instalment')
        .slice(0, 4)
        .map((r) => r.dueOn),
    ).toEqual(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30'])
  })

  it('leaves the NGN column empty for a foreign plan without a rate', () => {
    const { rows, totals } = run({ ...adaeze, currency: 'USD' })
    expect(rows.every((r) => r.amountNgn === null)).toBe(true)
    expect(totals?.totalNgn).toBeNull()
  })

  it('keeps kobo on the deposit and the last instalment only', () => {
    const { rows } = run({ ...adaeze, contractPrice: '1000000.01', charges: [], months: 3 })
    // Deposit 300,000.003 → 300,000.00; remainder 700,000.01 over 3: 233,334 × 2 and 233,332.01.
    expect(rows.map((r) => r.amount)).toEqual(['300000.00', '233334.00', '233334.00', '233332.01'])
  })

  it('digests every row’s kind, charge, label, date, amount and currency', () => {
    const { rows, digest } = run({ ...adaeze, months: 1, charges: [] })
    expect(digest).toBe(
      [
        '["deposit",null,"Deposit","2026-12-14","25500000.00","NGN"]',
        '["instalment",null,"Instalment 1","2027-01-14","59500000.00","NGN"]',
      ].join('\n'),
    )
    expect(scheduleDigest(rows)).toBe(digest)
  })

  it('changes the digest when only the currency or a charge’s name changes', () => {
    const base = run({ ...adaeze, months: 2 }).digest
    expect(run({ ...adaeze, months: 2, currency: 'USD' }).digest).not.toBe(base)
    const renamed = run({
      ...adaeze,
      months: 2,
      charges: [{ label: 'Survey fee', amount: '4250000', due: 'with_deposit' }],
    })
    expect(renamed.digest).not.toBe(base)
  })

  it('refuses months when the deposit is the whole price', () => {
    expect(
      firstError({ ...adaeze, deposit: { by: 'percent', percent: '100' }, months: 12 }),
    ).toEqual({
      field: 'months',
      message:
        'The deposit is the whole price, so there is nothing to pay monthly. Set months to 0.',
    })
  })

  it('shows a huge ≈ ₦ equivalent rather than failing the schedule', () => {
    const { errors, totals } = run({
      ...adaeze,
      currency: 'GBP',
      contractPrice: '999999999999',
      ngnRate: '999999999999.999999',
      charges: [],
    })
    expect(errors).toEqual([])
    expect(totals?.totalNgn?.length).toBeGreaterThan(20)
  })

  it('refuses a deposit date more than 10 years from today', () => {
    const at = (depositDueOn: string) => scheduleInput.safeParse({ ...adaeze, depositDueOn })
    expect(at('9999-12-01').error?.issues[0]?.message).toBe('Pick a date within 10 years of today.')
    expect(at('1990-01-01').success).toBe(false)
    expect(withinScheduleWindow('2036-12-08', '2026-12-08')).toBe(true)
    expect(withinScheduleWindow('2036-12-09', '2026-12-08')).toBe(false)
  })

  it('answers no rows and an empty digest when a field stops it', () => {
    expect(run({ ...adaeze, months: 30 })).toMatchObject({ rows: [], totals: null, digest: '' })
  })
})
