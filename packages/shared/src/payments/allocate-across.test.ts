import { describe, expect, it } from 'vitest'
import { Decimal } from '../common/decimal'
import type { AllocatableRow } from './allocate'
import { allocateAcross, type SaleRows } from './allocate-across'

const row = (id: string, dueOn: string, amount: string, o: Partial<AllocatableRow> = {}) => ({
  id,
  kind: 'instalment' as const,
  position: 1,
  label: `Instalment ${id}`,
  dueOn,
  amount,
  paid: '0.00',
  voided: false,
  ...o,
})

const sale = (id: string, number: number, rows: AllocatableRow[]): SaleRows => ({
  id,
  number,
  rows,
})

const total = (r: { receipts: { amount: string }[] }) =>
  r.receipts.reduce((s, x) => s.plus(x.amount), new Decimal(0)).toFixed(2)

describe('allocateAcross', () => {
  it('fills two sales by due date and gives each sale reached one receipt', () => {
    const out = allocateAcross(
      [
        sale('sub-161', 161, [row('b1', '2026-12-05', '3000000.00')]),
        sale('sub-150', 150, [row('a1', '2026-12-01', '1000000.00')]),
      ],
      '4500000.00',
    )
    expect(out.receipts).toEqual([
      expect.objectContaining({ subscriptionId: 'sub-150', amount: '1000000.00', credit: '0.00' }),
      expect.objectContaining({
        subscriptionId: 'sub-161',
        amount: '3500000.00',
        credit: '500000.00',
      }),
    ])
    expect(out.receipts[1]?.lines).toEqual([
      expect.objectContaining({ scheduleRowId: 'b1', amount: '3000000.00', leftAfter: '0.00' }),
    ])
    expect(total(out)).toBe('4500000.00')
  })

  it('breaks a tie on the same day and position by sale number', () => {
    const out = allocateAcross(
      [
        sale('sub-9', 9, [row('n9', '2026-12-01', '100.00')]),
        sale('sub-3', 3, [row('n3', '2026-12-01', '100.00')]),
      ],
      '150.00',
    )
    expect(out.receipts.map((r) => [r.subscriptionId, r.amount])).toEqual([
      ['sub-3', '100.00'],
      ['sub-9', '50.00'],
    ])
  })

  it('puts the deposit before an instalment due the same day, across sales', () => {
    const out = allocateAcross(
      [
        sale('s1', 1, [row('i', '2026-12-01', '100.00', { kind: 'instalment' })]),
        sale('s2', 2, [row('d', '2026-12-01', '100.00', { kind: 'deposit', position: 0 })]),
      ],
      '100.00',
    )
    expect(out.receipts.map((r) => r.subscriptionId)).toEqual(['s2'])
  })

  it('keeps what is left after every row as credit on the last sale reached', () => {
    const out = allocateAcross(
      [
        sale('s1', 1, [row('a', '2026-11-01', '100.00')]),
        sale('s2', 2, [row('b', '2026-10-01', '100.00')]),
      ],
      '250.00',
    )
    expect(out.receipts.map((r) => [r.subscriptionId, r.amount, r.credit])).toEqual([
      ['s2', '100.00', '0.00'],
      ['s1', '150.00', '50.00'],
    ])
  })

  it('skips paid and voided rows', () => {
    const out = allocateAcross(
      [
        sale('s1', 1, [
          row('paid', '2026-10-01', '100.00', { paid: '100.00' }),
          row('void', '2026-10-02', '100.00', { voided: true }),
          row('open', '2026-10-03', '100.00', { paid: '40.00' }),
        ]),
      ],
      '60.00',
    )
    expect(out.receipts[0]?.lines).toEqual([
      expect.objectContaining({ scheduleRowId: 'open', amount: '60.00', leftAfter: '0.00' }),
    ])
  })

  it('puts everything on the newest sale when nothing is owed anywhere', () => {
    const out = allocateAcross(
      [sale('old', 4, [row('a', '2026-10-01', '100.00', { paid: '100.00' })]), sale('new', 7, [])],
      '500.00',
    )
    expect(out.receipts).toEqual([
      { subscriptionId: 'new', amount: '500.00', lines: [], credit: '500.00' },
    ])
  })

  it('gives no receipts when the buyer has no open sale', () => {
    expect(allocateAcross([], '500.00')).toEqual({ receipts: [] })
  })

  it('is exact to the kobo with one-kobo rows', () => {
    const rows = Array.from({ length: 7 }, (_, i) =>
      row(`k${i}`, `2026-12-${String(i + 1).padStart(2, '0')}`, '0.01'),
    )
    const out = allocateAcross(
      [sale('a', 1, rows.slice(0, 3)), sale('b', 2, rows.slice(3))],
      '0.05',
    )
    expect(out.receipts.map((r) => [r.subscriptionId, r.amount, r.lines.length])).toEqual([
      ['a', '0.03', 3],
      ['b', '0.02', 2],
    ])
    expect(total(out)).toBe('0.05')
  })
})
