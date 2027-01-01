import type { AllocatableRow } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { coversOf, dueOn } from './due'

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
    expect(coversOf(dueOn(rows, '2026-12-15'), '1479167.00')).toBe('instalment 1')
  })

  it('takes everything due on or before the line day, to the kobo', () => {
    expect(coversOf(dueOn(rows, '2026-12-15'), '3958334.00')).toBe('all 2 due')
    // A day later the third row is due too.
    expect(coversOf(dueOn(rows, '2027-01-01'), '6437501.00')).toBe('all 3 due')
    expect(coversOf(dueOn(rows, '2026-12-31'), '6437501.00')).toBeNull()
  })

  it('is a Check for any other amount, a kobo off included', () => {
    expect(coversOf(dueOn(rows, '2026-12-15'), '1479166.99')).toBeNull()
    expect(coversOf(dueOn(rows, '2026-12-15'), '2479167.00')).toBeNull()
  })

  it('has nothing to match when everything is paid', () => {
    const paid = rows.map((r) => ({ ...r, paid: r.amount }))
    expect(dueOn(paid, '2027-01-01')).toEqual({ next: null, all: null })
  })
})
