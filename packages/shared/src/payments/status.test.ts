import { describe, expect, it } from 'vitest'
import { dueSoonOf, instalmentStatus, overdueBucket, percentPaid } from './status'

// Payments plan §4: a row's status from the row, what was paid on it and Lagos today.

const row = { dueOn: '2027-01-14', amount: '2479167.00', voided: false }

describe('instalmentStatus', () => {
  it('is upcoming more than 7 days out and due within them', () => {
    expect(instalmentStatus(row, '0.00', '2027-01-06')).toBe('upcoming')
    expect(instalmentStatus(row, '0.00', '2027-01-07')).toBe('due')
    expect(instalmentStatus(row, '0.00', '2027-01-14')).toBe('due')
  })

  it('is overdue from the day after its date', () => {
    expect(instalmentStatus(row, '0.00', '2027-01-15')).toBe('overdue')
    expect(instalmentStatus(row, '100.00', '2027-01-15')).toBe('overdue')
  })

  it('is part paid before its date, paid once covered, void when voided', () => {
    expect(instalmentStatus(row, '100.00', '2026-12-01')).toBe('partially_paid')
    expect(instalmentStatus(row, '2479167.00', '2027-03-01')).toBe('paid')
    expect(instalmentStatus({ ...row, voided: true }, '0.00', '2027-03-01')).toBe('void')
  })
})

describe('overdueBucket', () => {
  it('buckets the days past due', () => {
    expect(overdueBucket('2027-01-14', '2027-01-15')).toEqual({ days: 1, bucket: '1-30' })
    expect(overdueBucket('2027-01-14', '2027-02-14')).toEqual({ days: 31, bucket: '31-60' })
    expect(overdueBucket('2027-01-14', '2027-04-14')).toEqual({ days: 90, bucket: '61-90' })
    expect(overdueBucket('2027-01-14', '2027-04-15')).toEqual({ days: 91, bucket: '90+' })
  })
})

describe('percentPaid', () => {
  it('rounds down and reaches 100 only when fully paid', () => {
    expect(percentPaid('49.60', '100.00')).toBe(49)
    expect(percentPaid('99.99', '100.00')).toBe(99)
    expect(percentPaid('100.00', '100.00')).toBe(100)
    expect(percentPaid('0.00', '100.00')).toBe(0)
  })
})

describe('dueSoonOf', () => {
  const today = '2026-12-23'
  const line = (dueOn: string, amount: string, paid: string) => ({
    dueOn,
    amount,
    paid,
    status: instalmentStatus({ dueOn, amount, voided: false }, paid, today),
  })

  it('sums what is left on rows due from today to 7 days on, part-paid ones by their remainder', () => {
    const lines = [
      line('2026-12-22', '1000.00', '0.00'),
      line('2026-12-23', '2479167.00', '0.00'),
      line('2026-12-26', '2479167.00', '479167.00'),
      line('2026-12-30', '100.10', '0.00'),
      line('2026-12-31', '5000.00', '0.00'),
    ]
    expect(dueSoonOf(lines, today)).toEqual({
      amount: '4479267.10',
      rows: 3,
      firstDueOn: '2026-12-23',
    })
  })

  it('leaves out paid and void rows, and is null when nothing is due', () => {
    const paid = line('2026-12-24', '1000.00', '1000.00')
    const voided = { ...line('2026-12-24', '1000.00', '0.00'), status: 'void' as const }
    expect(dueSoonOf([paid, voided, line('2027-01-14', '1.00', '0.00')], today)).toBeNull()
  })

  it('finds the earliest date whatever the rows’ order', () => {
    const lines = [line('2026-12-29', '1.00', '0.00'), line('2026-12-24', '1.00', '0.00')]
    expect(dueSoonOf(lines, today)?.firstDueOn).toBe('2026-12-24')
  })
})
