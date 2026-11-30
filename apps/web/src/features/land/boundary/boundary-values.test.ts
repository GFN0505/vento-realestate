import { describe, expect, it } from 'vitest'
import {
  type BoundaryDraft,
  blankBeacon,
  closingSide,
  draftFrom,
  draftProblems,
  firstProblemPlace,
  localResult,
  newDraft,
  sidesByRow,
  swapped,
  toBoundaryInput,
  withPasted,
} from './boundary-values'

const SYSTEM = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'

// Plot 22, Folu Ayo (seed, Minna / UTM 31N): 4.18 ha, against 4.20 ha on the survey plan.
const PLOT_22 = [
  { label: 'SC/LA 4410', easting: '587580.67', northing: '714953.05' },
  { label: 'SC/LA 4411', easting: '587791.58', northing: '714967.57' },
  { label: 'SC/LA 4412', easting: '587844.82', northing: '714829.27' },
  { label: 'SC/LA 4413', easting: '587716.90', northing: '714773.95' },
  { label: 'SC/LA 4414', easting: '587562.69', northing: '714806.45' },
]

const plot22 = (patch: Partial<BoundaryDraft> = {}): BoundaryDraft => ({
  ...withPasted(newDraft(SYSTEM), PLOT_22),
  ...patch,
})

describe('a boundary as it is typed', () => {
  it('starts with three blank beacons and no coordinate system picked by hand', () => {
    const draft = newDraft('')
    expect(draft.beacons).toHaveLength(3)
    expect(draft.systemPicked).toBe(false)
  })

  it('sends only the rows with something in them, without separators or blank labels', () => {
    const draft = plot22()
    draft.beacons[0] = {
      ...(draft.beacons[0] as BoundaryDraft['beacons'][0]),
      easting: '587,580.67 ',
    }
    draft.beacons.push(blankBeacon(), { ...blankBeacon(), easting: '587600', northing: '714900' })

    const input = toBoundaryInput({ ...draft, planArea: { value: '4.20', unit: 'ha' } })

    expect(input.beacons).toHaveLength(6)
    expect(input.beacons[0]).toEqual({
      label: 'SC/LA 4410',
      easting: '587580.67',
      northing: '714953.05',
    })
    expect(input.beacons[5]).toEqual({ easting: '587600', northing: '714900' })
    expect(input.surveyPlanArea).toEqual({ value: '4.20', unit: 'ha' })
  })

  it('works out the area on the device and says it matches the survey plan within 1%', () => {
    const result = localResult(plot22({ planArea: { value: '4.20', unit: 'ha' } }), '50000.00')
    expect(result?.areaSqm).toBe('41790.07')
    expect(result?.comparison).toMatchObject({
      against: 'survey_plan',
      differencePercent: '0.5',
      withinTolerance: true,
    })
  })

  it('compares with the parcel’s size when no survey plan area is typed', () => {
    const result = localResult(plot22(), '40500.00')
    expect(result?.comparison).toMatchObject({ against: 'size', withinTolerance: false })
  })

  it('has no result until the ring is sound', () => {
    const draft = plot22()
    draft.beacons[2] = { ...(draft.beacons[2] as BoundaryDraft['beacons'][0]), easting: 'abc' }
    expect(localResult(draft, null)).toBeNull()
  })
})

describe('where a boundary’s problems show', () => {
  it('puts a field problem on its cell, with the shared words', () => {
    const draft = plot22()
    const row = draft.beacons[1] as BoundaryDraft['beacons'][0]
    draft.beacons[1] = { ...row, northing: '712,880.1234' }
    expect(draftProblems(draft)[`${row.key}.northing`]).toBe(
      'Enter the northing in metres, like 712880.15',
    )
  })

  it('puts a crossing on the row that closes it, and focus goes there first', () => {
    const [a, b, c, d] = PLOT_22 as [
      (typeof PLOT_22)[0],
      (typeof PLOT_22)[0],
      (typeof PLOT_22)[0],
      (typeof PLOT_22)[0],
    ]
    // A bow tie: 4410 → 4412 → 4411 → 4413.
    const draft = withPasted(newDraft(SYSTEM), [a, c, b, d])
    const problems = draftProblems(draft)
    const row = draft.beacons[2] as BoundaryDraft['beacons'][0]
    expect(problems[row.key]).toMatch(/^The boundary crosses itself between/)
    expect(firstProblemPlace(draft, problems)).toBe(row.key)
  })

  it('names a label used twice on its own label cell', () => {
    const draft = withPasted(newDraft(SYSTEM), [
      ...PLOT_22.slice(0, 4),
      { ...(PLOT_22[4] as (typeof PLOT_22)[0]), label: 'SC/LA 4410' },
    ])
    const last = draft.beacons[4] as BoundaryDraft['beacons'][0]
    expect(draftProblems(draft)[`${last.key}.label`]).toBe('SC/LA 4410 is listed twice.')
  })

  it('asks for at least three beacons, and for the coordinate system', () => {
    const problems = draftProblems(newDraft(''))
    expect(problems.beacons).toBe('Add at least 3 beacons.')
    expect(problems.system).toBe('Choose the coordinate system on the survey plan')
  })

  it('drops a closing repeat of the first beacon rather than refusing it', () => {
    const draft = withPasted(newDraft(SYSTEM), [...PLOT_22, PLOT_22[0] as (typeof PLOT_22)[0]])
    expect(draftProblems(draft)).toEqual({})
    expect(localResult(draft, null)?.beacons).toHaveLength(5)
  })
})

describe('the grid’s helpers', () => {
  it('shows each row the side that ends at its beacon, and the closing side on its own', () => {
    const draft = plot22()
    expect(Object.values(sidesByRow(draft))).toEqual([null, '211.4', '148.2', '139.4', '157.6'])
    expect(closingSide(draft)).toEqual({ from: 'SC/LA 4414', to: 'SC/LA 4410', metres: '147.7' })
    expect(closingSide(withPasted(newDraft(SYSTEM), PLOT_22.slice(0, 2)))).toBeNull()
  })

  it('swaps easting and northing on every beacon', () => {
    const draft = swapped(plot22())
    expect(draft.beacons[0]).toMatchObject({ easting: '714953.05', northing: '587580.67' })
  })

  it('edits a boundary as typed, in hectares when they read exactly, else in m²', () => {
    const boundary = {
      coordinateSystem: { id: SYSTEM },
      beacons: PLOT_22,
      surveyPlanAreaSqm: '42000.00',
    } as Parameters<typeof draftFrom>[0]
    expect(draftFrom(boundary)).toMatchObject({
      coordinateSystemId: SYSTEM,
      systemPicked: true,
      planArea: { value: '4.2', unit: 'ha' },
    })
    expect(draftFrom({ ...boundary, surveyPlanAreaSqm: '41790.07' }).planArea).toEqual({
      value: '41790.07',
      unit: 'sqm',
    })
  })
})
