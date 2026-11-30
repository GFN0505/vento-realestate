import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { newDraft } from './boundary-values'
import { useBoundaryDraft } from './use-boundary-draft'

const LAGOS = 'minna-utm-31n'
const FCT = 'minna-utm-32n'
const WEST_BELT = 'minna-west-belt'

describe('the coordinate system while a boundary is typed', () => {
  it('starts on the state’s default and follows a change of state, without counting as a change', () => {
    const { result, rerender } = renderHook(
      ({ fallback }) => useBoundaryDraft(() => newDraft(''), fallback),
      {
        initialProps: { fallback: LAGOS },
      },
    )
    expect(result.current.draft.coordinateSystemId).toBe(LAGOS)

    rerender({ fallback: FCT })
    expect(result.current.draft.coordinateSystemId).toBe(FCT)
    expect(result.current.dirty).toBe(false)
  })

  it('stays where it was picked by hand, whatever the state', () => {
    const { result, rerender } = renderHook(
      ({ fallback }) => useBoundaryDraft(() => newDraft(''), fallback),
      {
        initialProps: { fallback: LAGOS },
      },
    )
    act(() => result.current.pickSystem(WEST_BELT))
    rerender({ fallback: FCT })

    expect(result.current.draft.coordinateSystemId).toBe(WEST_BELT)
    expect(result.current.dirty).toBe(true)
  })

  it('shows every problem on save and names the first', () => {
    const { result } = renderHook(() => useBoundaryDraft(() => newDraft(''), ''))
    expect(result.current.shown).toEqual({})

    let first: string | null = null
    act(() => {
      first = result.current.reveal()
    })
    expect(first).toBe('system')
    expect(result.current.shown.beacons).toBe('Add at least 3 beacons.')
  })
})
