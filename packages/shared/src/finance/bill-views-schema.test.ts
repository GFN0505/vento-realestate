import { describe, expect, it } from 'vitest'
import { billEvent } from '../bills/schema'
import { billDueRow, financeHome } from './home-schema'
import { spentTile } from './overview-schema'

// Finance slice 9 PR 2: the Spent tile, Home's Bills to pay rows and the bill history's payment
// row. Spent can read below zero (a month with more reversed than paid); money stays text.

const ID = '0190a000-0000-7000-8000-000000000001'

describe('the Spent tile', () => {
  it('takes a month below zero and refuses a number', () => {
    const tile = {
      amountNgn: '-13437500.00',
      lastMonthNgn: '20678000.00',
      count: 0,
      whtNgn: '-250000.00',
      perCompany: [{ entityId: ID, name: 'Victoria Gardens Dev. Ltd', amountNgn: '-13437500.00' }],
    }
    expect(spentTile.parse(tile)).toEqual(tile)
    expect(spentTile.safeParse({ ...tile, amountNgn: 20678000 }).success).toBe(false)
    expect(spentTile.safeParse({ ...tile, amountNgn: '20678000' }).success).toBe(false)
  })
})

describe('Bills to pay on Finance home', () => {
  const row = {
    billId: ID,
    number: 'BILL-0002',
    vendorName: 'Lagos Roofing Co.',
    companyName: 'Victoria Gardens Dev. Ltd',
    dueDate: '2027-01-09',
    dueWords: 'Due 9 Jan 2027',
    overdue: false,
    outstanding: '26875000.00',
  }

  it('reads a row with what is left as text', () => {
    expect(billDueRow.parse(row)).toEqual(row)
    expect(billDueRow.safeParse({ ...row, outstanding: 26875000 }).success).toBe(false)
  })

  it('is optional on Home and holds at most five rows', () => {
    expect(financeHome.shape.billsDue.safeParse(undefined).success).toBe(true)
    expect(financeHome.shape.billsDueMore.safeParse(undefined).success).toBe(true)
    const six = Array.from({ length: 6 }, () => row)
    expect(financeHome.shape.billsDue.safeParse(six).success).toBe(false)
    expect(financeHome.shape.billsDue.safeParse(six.slice(0, 5)).success).toBe(true)
  })
})

describe('a payment in the bill history', () => {
  it('carries the amount settled', () => {
    const event = {
      kind: 'payment_recorded',
      by: 'Tunde Bakare',
      at: '2026-12-20T10:00:00.000Z',
      note: null,
      amount: '13437500.00',
    }
    expect(billEvent.parse(event)).toEqual(event)
    expect(billEvent.parse({ ...event, amount: undefined }).amount).toBeUndefined()
  })
})
