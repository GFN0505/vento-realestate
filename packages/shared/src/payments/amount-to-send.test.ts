import { describe, expect, it } from 'vitest'
import type { AllocatableRow } from './allocate'
import { amountToSend, amountToSendLead, coversOf, dueBy } from './amount-to-send'

// Rule (3)'s amounts (owner §13 Q3): the balance left on the earliest unpaid row, or everything
// due on or before the line's day. Anything else is a Check.

const row = (
  position: number,
  dueOn: string,
  amount: string,
  paid = '0.00',
  kind: AllocatableRow['kind'] = 'instalment',
): AllocatableRow => ({
  id: `r${position}`,
  kind,
  position,
  label: kind === 'deposit' ? 'Deposit' : `Instalment ${position - 1}`,
  dueOn,
  amount,
  paid,
  voided: false,
})

const rows = [
  row(1, '2026-10-01', '25500000.00', '25500000.00', 'deposit'),
  row(2, '2026-11-01', '2479167.00', '1000000.00'),
  row(3, '2026-12-01', '2479167.00'),
  row(4, '2027-01-01', '2479167.00'),
]

describe('what a SUB line can be exact against', () => {
  it('takes the balance left on the earliest unpaid row', () => {
    expect(coversOf(dueBy(rows, '2026-12-15'), '1479167.00')).toBe('instalment 1')
  })

  it('takes everything due on or before the line day, to the kobo', () => {
    expect(coversOf(dueBy(rows, '2026-12-15'), '3958334.00')).toBe('all 2 due')
    // A day later the third row is due too.
    expect(coversOf(dueBy(rows, '2027-01-01'), '6437501.00')).toBe('all 3 due')
    expect(coversOf(dueBy(rows, '2026-12-31'), '6437501.00')).toBeNull()
  })

  it('is a Check for any other amount, a kobo off included', () => {
    expect(coversOf(dueBy(rows, '2026-12-15'), '1479166.99')).toBeNull()
    expect(coversOf(dueBy(rows, '2026-12-15'), '2479167.00')).toBeNull()
  })

  it('has nothing to match when everything is paid', () => {
    const paid = rows.map((r) => ({ ...r, paid: r.amount }))
    expect(dueBy(paid, '2027-01-01')).toEqual({ next: null, all: null })
  })

  it('tells the buyer to send what is due, else the next row, else nothing', () => {
    // Two rows due by 15 Dec (the rest of instalment 1, all of instalment 2).
    expect(amountToSend(rows, '2026-12-15')).toBe('3958334.00')
    // On the day instalment 3 falls due it joins; before anything is due, the next row.
    expect(amountToSend(rows, '2027-01-01')).toBe('6437501.00')
    expect(amountToSend(rows, '2026-10-15')).toBe('1479167.00')
    expect(
      amountToSend(
        rows.map((r) => ({ ...r, paid: r.amount })),
        '2027-01-01',
      ),
    ).toBeNull()
  })

  it('is always an amount the matcher calls Exact on the same day', () => {
    for (const day of ['2026-10-15', '2026-12-01', '2026-12-15', '2027-01-01', '2027-06-01']) {
      const amount = amountToSend(rows, day)
      expect(amount && coversOf(dueBy(rows, day), amount)).toBeTruthy()
    }
  })
})

describe('amountToSend: edges', () => {
  it('has nothing to say for a sale with no rows', () => {
    expect(amountToSend([], '2027-01-01')).toBeNull()
    expect(dueBy([], '2027-01-01')).toEqual({ next: null, all: null })
  })

  it('adds overdue and due today, never a future row', () => {
    const three = [
      row(2, '2026-12-01', '100.10', '0.05'),
      row(3, '2027-01-01', '100.20'),
      row(4, '2027-01-02', '100.30'),
    ]
    expect(amountToSend(three, '2027-01-01')).toBe('200.25')
    expect(amountToSend(three, '2027-01-02')).toBe('300.55')
  })

  it('asks for the next row while nothing is due, the day before it falls due', () => {
    const two = [row(2, '2028-02-29', '500.00', '120.00'), row(3, '2028-03-31', '500.00')]
    expect(amountToSend(two, '2028-02-28')).toBe('380.00')
    expect(amountToSend(two, '2028-03-30')).toBe('380.00')
    expect(amountToSend(two, '2028-03-31')).toBe('880.00')
  })

  it('ignores voided and overpaid rows', () => {
    const mixed = [
      { ...row(2, '2026-11-01', '100.00'), voided: true },
      row(3, '2026-12-01', '100.00', '150.00'),
      row(4, '2027-02-01', '100.00'),
    ]
    expect(amountToSend(mixed, '2027-01-01')).toBe('100.00')
  })

  it('takes the deposit first when a charge and an instalment share the next date', () => {
    const sameDay = [
      row(3, '2027-02-01', '30.00'),
      row(2, '2027-02-01', '20.00', '0.00', 'charge'),
      row(1, '2027-02-01', '10.00', '0.00', 'deposit'),
    ]
    expect(amountToSend(sameDay, '2027-01-01')).toBe('10.00')
    expect(amountToSend(sameDay, '2027-02-01')).toBe('60.00')
  })
})

describe('the label for the amount to send (the payment page, B2)', () => {
  it('is due now when a row is due on or before the day, the due date included', () => {
    expect(amountToSendLead(rows, '2026-11-01')).toEqual({ kind: 'due_now' })
  })

  it('is the earliest unpaid row’s date when nothing is due yet, the day before it too', () => {
    const paidToNov = [rows[0] as AllocatableRow, row(2, '2026-11-01', '2479167.00', '2479167.00')]
    const ahead = [...paidToNov, row(3, '2026-12-01', '2479167.00')]
    expect(amountToSendLead(ahead, '2026-11-30')).toEqual({ kind: 'next_due', dueOn: '2026-12-01' })
    expect(amountToSendLead(ahead, '2026-12-01')).toEqual({ kind: 'due_now' })
  })

  it('is due now with nothing open (the page shows nothing due instead)', () => {
    expect(amountToSendLead([rows[0] as AllocatableRow], '2026-12-01')).toEqual({ kind: 'due_now' })
  })
})
