import { describe, expect, it } from 'vitest'
import { CBN_THU, poundDraft, TODAY } from './fx.fixture'
import { baseOf, differsFromCbn, fxOf, isEdited, untouched } from './fx-base'

const cbn = baseOf(CBN_THU, poundDraft().lastRate)
const last = baseOf(null, poundDraft().lastRate)

describe('The rate Record receipt offers', () => {
  it('offers the CBN rate first, else the last rate used, else nothing', () => {
    expect(cbn).toMatchObject({ kind: 'cbn', label: 'CBN · Thu 24 Dec 2026' })
    expect(last).toMatchObject({ kind: 'last', date: '2026-12-07' })
    expect(baseOf(null, null)).toBeNull()
    expect(fxOf(cbn, TODAY)).toEqual({
      rate: '1975',
      source: 'cbn_official',
      date: '2026-12-24',
      why: '',
    })
    expect(fxOf(null, TODAY)).toEqual({ rate: '', source: '', date: TODAY, why: '' })
  })

  it('is Edited only once the rate differs, and says by how much from CBN', () => {
    const typed = { ...fxOf(cbn, TODAY), rate: '2016.50' }
    expect(isEdited(fxOf(cbn, TODAY), cbn)).toBe(false)
    expect(isEdited({ ...fxOf(cbn, TODAY), rate: '1975.00' }, cbn)).toBe(false)
    expect(isEdited(typed, cbn)).toBe(true)
    expect(differsFromCbn(typed, cbn)).toBe('2.1')
    expect(differsFromCbn({ ...typed, rate: '1975.99' }, cbn)).toBe('0.1')
    // A carried-over rate is never "CBN" to differ from.
    expect(differsFromCbn({ ...fxOf(last, TODAY), rate: '2016.50' }, last)).toBeNull()
  })

  it('lets a new day’s offer replace only what was offered, never what was typed', () => {
    expect(untouched(fxOf(cbn, TODAY), cbn)).toBe(true)
    expect(untouched({ ...fxOf(cbn, TODAY), rate: '1980' }, cbn)).toBe(false)
    expect(untouched({ ...fxOf(cbn, TODAY), source: 'bank' }, cbn)).toBe(false)
    expect(untouched(fxOf(null, TODAY), null)).toBe(true)
  })
})
