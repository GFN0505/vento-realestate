import { describe, expect, it } from 'vitest'
import {
  blankRow,
  blankType,
  checkRun,
  RANGE_INVALID,
  rowNumbers,
  runInput,
  TOO_MANY,
} from './add-units-values'

const PROJECT = '01900000-0000-7000-8000-000000000001'
const TYPE = '01900000-0000-7000-8000-0000000000c1'

const row = (from: string, to = '', type = TYPE, blockName = 'Block A') => ({
  ...blankRow(type, blockName),
  from,
  to,
})

describe('Add units rows', () => {
  it('reads a range as its units, keeping the digits’ width', () => {
    expect(rowNumbers(row('a-01', 'A-20'))).toHaveLength(20)
    expect(rowNumbers(row('A-01', 'A-03'))).toEqual(['A-01', 'A-02', 'A-03'])
    expect(rowNumbers(row(''))).toEqual([])
  })

  it('turns rows and an inline type into the shared input, only types a row uses', () => {
    const fresh = { ...blankType(), name: '4-bed terrace', bedrooms: '4', sizeSqm: '220' }
    const unused = { ...blankType(), name: 'Shop' }
    const input = runInput(
      PROJECT,
      [row('C-01', 'C-20', `new:${fresh.key}`, 'Block C'), row('A-01', '')],
      [fresh, unused],
    )
    expect(input.rows[0]).toEqual({
      blockName: 'Block C',
      from: 'C-01',
      to: 'C-20',
      newTypeKey: fresh.key,
      sizeSqm: null,
    })
    expect(input.rows[1]).toMatchObject({ typeId: TYPE, to: null })
    expect(input.newTypes).toEqual([
      { key: fresh.key, name: '4-bed terrace', kind: 'house', bedrooms: 4, sizeSqm: '220' },
    ])
  })

  it('says beside the row what’s wrong with a range, before any request', () => {
    const bad = row('A-01', 'B-20')
    const run = checkRun(PROJECT, [bad], [])
    expect(run.ok).toBe(false)
    if (!run.ok) expect(run.problems[`${bad.key}-to`]).toBe(RANGE_INVALID)
  })

  it('refuses a number in two rows and more than 500 units', () => {
    const a = row('A-01', 'A-10')
    const b = row('A-05', 'A-06')
    const twice = checkRun(PROJECT, [a, b], [])
    expect(!twice.ok && twice.problems[`${b.key}-from`]).toBe('A-05 is in two rows.')
    const big = checkRun(PROJECT, [row('A-001', 'A-400'), row('B-001', 'B-200')], [])
    expect(!big.ok && big.problems.run).toBe(TOO_MANY)
  })

  it('asks for a type and the new type’s name', () => {
    const fresh = blankType()
    const noType = row('A-01', '', '')
    const inline = row('B-01', '', `new:${fresh.key}`)
    const run = checkRun(PROJECT, [noType, inline], [fresh])
    expect(!run.ok && run.problems[`${noType.key}-type`]).toBe('Choose a type')
    expect(!run.ok && run.problems[`${fresh.key}-name`]).toBe('Name the type, like 3-bed terrace')
  })

  it('passes a good run with its count', () => {
    const run = checkRun(PROJECT, [row('A-01', 'A-20'), row('B-01', 'B-20')], [])
    expect(run.ok && run.count).toBe(40)
  })
})
