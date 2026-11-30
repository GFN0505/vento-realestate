import type { Beacon } from '@vento/shared'
import { useState } from 'react'
import {
  type BoundaryDraft,
  blankBeacon,
  type DraftBeacon,
  type DraftProblems,
  draftProblems,
  firstProblemPlace,
  plainNumber,
  swapped,
  withPasted,
} from './boundary-values'

type Cell = 'label' | 'easting' | 'northing'

/** What makes two drafts the same to a person (row keys are only for React). */
const comparable = (d: BoundaryDraft) =>
  JSON.stringify([
    d.coordinateSystemId,
    d.beacons.map((b) => [b.label.trim(), plainNumber(b.easting), plainNumber(b.northing)]),
    d.planArea,
  ])

/**
 * The beacon grid's state. Problems show when a cell is left (or the area), every ring problem
 * once the grid has been touched, and everything on save; a problem showing clears as soon as
 * it's fixed. Nothing typed is ever thrown away.
 *
 * Until someone picks a coordinate system by hand, it is the state's default (`defaultSystemId`)
 * and follows a change of state (plan §8).
 */
export function useBoundaryDraft(initial: () => BoundaryDraft, defaultSystemId?: string) {
  const [start] = useState(initial)
  const [held, setDraft] = useState(start)
  const draft: BoundaryDraft = held.systemPicked
    ? held
    : { ...held, coordinateSystemId: defaultSystemId ?? held.coordinateSystemId }
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set())
  const [ringShown, setRingShown] = useState(false)
  const [all, setAll] = useState(false)
  // Cheap even at 200 beacons (the crossing test is O(n²) on integers): no memo needed.
  const problems = draftProblems(draft)
  const rowKeys = new Set(draft.beacons.map((b) => b.key))

  const shown: DraftProblems = {}
  for (const [place, message] of Object.entries(problems)) {
    const ring = rowKeys.has(place)
    const visible = all || touched.has(place) || (ring && ringShown)
    if (visible && message) shown[place] = message
  }

  const touch = (place: string) => setTouched((prev) => new Set(prev).add(place))
  const update = (next: (d: BoundaryDraft) => BoundaryDraft) => setDraft((d) => next(d))
  const editRow = (key: string, patch: Partial<DraftBeacon>) =>
    update((d) => ({
      ...d,
      beacons: d.beacons.map((b) => (b.key === key ? { ...b, ...patch } : b)),
    }))

  return {
    draft,
    problems,
    shown,
    // What was typed or picked, not a default that arrived or followed the state.
    dirty: comparable(held) !== comparable(start),
    setCell: (key: string, cell: Cell, value: string) => editRow(key, { [cell]: value }),
    /** Leaving a cell: numbers lose their separators, and its problem (and the ring's) show. */
    leaveCell: (key: string, cell: Cell) => {
      if (cell !== 'label') {
        const row = draft.beacons.find((b) => b.key === key)
        if (row && row[cell] !== plainNumber(row[cell]))
          editRow(key, { [cell]: plainNumber(row[cell]) })
      }
      touch(`${key}.${cell}`)
      if (cell !== 'label') setRingShown(true)
    },
    addBeacon: () => {
      const row = blankBeacon()
      update((d) => ({ ...d, beacons: [...d.beacons, row] }))
      return row.key
    },
    removeBeacon: (key: string) => {
      update((d) => ({ ...d, beacons: d.beacons.filter((b) => b.key !== key) }))
      setRingShown(true)
    },
    /** Picked by hand: from now on it stays, whatever the state. */
    pickSystem: (coordinateSystemId: string) =>
      update((d) => ({ ...d, coordinateSystemId, systemPicked: true })),
    setPlanArea: (patch: Partial<BoundaryDraft['planArea']>) =>
      update((d) => ({ ...d, planArea: { ...d.planArea, ...patch } })),
    leavePlanArea: () => touch('planArea'),
    paste: (beacons: readonly Beacon[]) => {
      update((d) => withPasted(d, beacons))
      setTouched(new Set())
      setRingShown(true)
    },
    swap: () => {
      update(swapped)
      setRingShown(true)
    },
    /** Save: every problem shows. The place of the first, for focus; null when there are none. */
    reveal: (): string | null => {
      setAll(true)
      return firstProblemPlace(draft, problems)
    },
  }
}

export type BoundaryDraftApi = ReturnType<typeof useBoundaryDraft>
