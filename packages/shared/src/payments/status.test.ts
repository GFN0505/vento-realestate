import { describe, expect, it } from 'vitest'
import { instalmentStatus, overdueBucket, percentPaid } from './status'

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
