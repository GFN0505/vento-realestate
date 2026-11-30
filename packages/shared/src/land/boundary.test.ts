import { describe, expect, it } from 'vitest'
import {
  AREA_TOLERANCE_PERCENT,
  type Beacon,
  boundaryAreaSqm,
  boundaryTooLarge,
  closeRing,
  compareArea,
  MAX_BEACONS,
  OVERLAP_CROSS_SYSTEM_PERCENT,
  OVERLAP_SAME_SYSTEM_SQM,
  ringProblems,
  sideLengths,
} from './boundary'
import { paddedStateBox, STATE_BOXES } from './state-boxes'

const b = (easting: string, northing: string, label: string | null = null): Beacon => ({
  label,
  easting,
  northing,
})

/** The ParcelEditor board's five beacons (SC/LA 4410–4414), as printed on it. */
const BOARD: Beacon[] = [
  b('541208.42', '712880.15', 'SC/LA 4410'),
  b('541512.80', '712901.33', 'SC/LA 4411'),
  b('541590.17', '712701.08', 'SC/LA 4412'),
  b('541404.66', '712620.92', 'SC/LA 4413'),
  b('541181.30', '712668.44', 'SC/LA 4414'),
]

const square = (side: number): Beacon[] => [
  b('500000', '700000'),
  b(String(500000 + side), '700000'),
  b(String(500000 + side), String(700000 + side)),
  b('500000', String(700000 + side)),
]

describe('the boundary settings', () => {
  it('keeps the product thresholds the owner approved', () => {
    expect(AREA_TOLERANCE_PERCENT).toBe('1')
    expect(OVERLAP_SAME_SYSTEM_SQM).toBe(10)
    expect(OVERLAP_CROSS_SYSTEM_PERCENT).toBe(2)
    expect(MAX_BEACONS).toBe(200)
  })
})

describe('boundaryAreaSqm', () => {
  it('works out the board’s own beacons as 8.75 ha, not the 4.20 ha it labels', () => {
    expect(boundaryAreaSqm(BOARD)).toBe('87493.72')
  })

  it('gives the same area for either winding', () => {
    expect(boundaryAreaSqm([...BOARD].reverse())).toBe(boundaryAreaSqm(BOARD))
  })

  it('sums exactly where floats drift', () => {
    // 0.1 + 0.2 style drift: a 0.3 m × 0.3 m square at a large easting.
    const ring = [
      b('1999999.1', '1999999.1'),
      b('1999999.4', '1999999.1'),
      b('1999999.4', '1999999.4'),
      b('1999999.1', '1999999.4'),
    ]
    expect(boundaryAreaSqm(ring)).toBe('0.09')
    expect(boundaryAreaSqm(square(100))).toBe('10000.00')
  })
})

describe('sideLengths', () => {
  it('measures each side to 0.1 m, the last back to the first', () => {
    expect(sideLengths(BOARD)).toEqual(['305.1', '214.7', '202.1', '228.4', '213.4'])
  })
})

describe('closeRing', () => {
  it('drops a closing repeat of the first beacon’s coordinates, labelled or not', () => {
    expect(closeRing([...BOARD, b('541208.42', '712880.15', 'SC/LA 4410')])).toEqual(BOARD)
    expect(closeRing([...BOARD, b('541208.420', '712880.150')])).toEqual(BOARD)
  })

  it('keeps a last beacon with the first’s label but other coordinates, for the label rule', () => {
    const typo = b('541181.31', '712668.44', 'SC/LA 4410')
    expect(closeRing([...BOARD, typo])).toHaveLength(6)
    expect(ringProblems(closeRing([...BOARD, typo]))).toEqual([
      { path: ['beacons', 5, 'label'], message: 'SC/LA 4410 is listed twice.' },
    ])
  })

  it('leaves an open ring alone', () => {
    expect(closeRing(BOARD)).toEqual(BOARD)
  })
})

describe('ringProblems', () => {
  it('accepts the board’s ring', () => {
    expect(ringProblems(BOARD)).toEqual([])
  })

  it('needs at least 3 beacons', () => {
    expect(ringProblems(BOARD.slice(0, 2))).toEqual([
      { path: ['beacons'], message: 'Add at least 3 beacons.' },
    ])
  })

  it('names a label given twice on its row', () => {
    const ring = [...BOARD.slice(0, 4), b('541181.30', '712668.44', 'SC/LA 4412')]
    expect(ringProblems(ring)).toEqual([
      { path: ['beacons', 4, 'label'], message: 'SC/LA 4412 is listed twice.' },
    ])
  })

  it('refuses two beacons in a row at the same point', () => {
    const ring = [BOARD[0], BOARD[1], b('541512.80', '712901.33'), BOARD[2]] as Beacon[]
    expect(ringProblems(ring)).toEqual([
      { path: ['beacons', 2], message: 'Beacon 3 is at the same point as SC/LA 4411.' },
    ])
  })

  it('names the two sides of a bow-tie', () => {
    const bowTie = [BOARD[0], BOARD[1], BOARD[3], BOARD[2], BOARD[4]] as Beacon[]
    expect(ringProblems(bowTie)).toEqual([
      {
        path: ['beacons', 3],
        message:
          'The boundary crosses itself between SC/LA 4411–SC/LA 4413 and SC/LA 4412–SC/LA 4414. Check the order of the beacons.',
      },
    ])
  })

  it('refuses a ring that touches itself at a beacon', () => {
    // The fifth beacon sits on the first side.
    const ring = [
      b('0.001', '0.001'),
      b('100', '0.001'),
      b('100', '100'),
      b('50', '100'),
      b('50', '0.001'),
    ]
    expect(ringProblems(ring)[0]?.message).toMatch(/crosses itself/)
  })

  it('refuses a side that doubles back on the one before', () => {
    const spike = [b('10', '10'), b('110', '10'), b('60', '10'), b('60', '80')]
    expect(ringProblems(spike)[0]?.message).toMatch(/crosses itself/)
  })

  it('accepts three beacons in a straight line along one side', () => {
    const ring = [b('10', '10'), b('60', '10'), b('110', '10'), b('110', '110'), b('10', '110')]
    expect(ringProblems(ring)).toEqual([])
    expect(boundaryAreaSqm(ring)).toBe('10000.00')
  })

  it('refuses beacons that enclose no land', () => {
    expect(ringProblems([b('10', '10'), b('20', '20'), b('40', '40')])).toEqual([
      expect.objectContaining({ path: ['beacons', 2] }),
    ])
  })

  it('refuses a ring whose area rounds to 0.00 m², as the database would', () => {
    const speck = [b('10.001', '10.001'), b('10.002', '10.001'), b('10.001', '10.003')]
    expect(boundaryAreaSqm(speck)).toBe('0.00')
    expect(ringProblems(speck)).toEqual([
      {
        path: ['beacons'],
        message: "These beacons don't enclose any land. Check the coordinates.",
      },
    ])
  })

  it('waits for the fields while a coordinate isn’t a number yet', () => {
    expect(ringProblems([b('10', '10'), b('x', '20'), b('40', '40')])).toEqual([])
  })
})

describe('compareArea', () => {
  const plan = (sqm: string) => ({ surveyPlanAreaSqm: sqm, sizeSqm: '50000.00' })

  it('counts up to 1.00% as matching the survey plan, and 1.01% as not', () => {
    expect(compareArea('10099.00', plan('10000.00'))).toEqual({
      against: 'survey_plan',
      targetSqm: '10000.00',
      differencePercent: '1.0',
      withinTolerance: true,
    })
    expect(compareArea('10100.00', plan('10000.00')).withinTolerance).toBe(true)
    expect(compareArea('10101.00', plan('10000.00')).withinTolerance).toBe(false)
    expect(compareArea('9899.00', plan('10000.00')).withinTolerance).toBe(false)
  })

  it('compares Plot 22’s 4.18 ha with the plan’s 4.20 ha as 0.5%', () => {
    expect(compareArea('41790.07', plan('42000.00'))).toMatchObject({
      differencePercent: '0.5',
      withinTolerance: true,
    })
  })

  it('compares with the parcel’s size when the plan’s area isn’t typed', () => {
    expect(compareArea('11300.16', { surveyPlanAreaSqm: null, sizeSqm: '11000.00' })).toEqual({
      against: 'size',
      targetSqm: '11000.00',
      differencePercent: '2.7',
      withinTolerance: false,
    })
  })
})

describe('boundaryTooLarge', () => {
  it('allows up to 10 km across and 10 km², and refuses more', () => {
    expect(boundaryTooLarge(square(3100))).toBe(false)
    expect(boundaryTooLarge(square(3200))).toBe(true)
    const sliver = [b('500000', '700000'), b('510000.001', '700000'), b('510000.001', '700001')]
    expect(boundaryTooLarge(sliver)).toBe(true)
    expect(boundaryTooLarge(BOARD)).toBe(false)
  })
})

describe('STATE_BOXES', () => {
  it('has a box for every state, inside the Nigeria box, and pads it', () => {
    expect(Object.keys(STATE_BOXES)).toHaveLength(37)
    for (const box of Object.values(STATE_BOXES)) {
      expect(box.minLng).toBeLessThan(box.maxLng)
      expect(box.minLat).toBeLessThan(box.maxLat)
      expect(box.minLng).toBeGreaterThanOrEqual(2.5)
      expect(box.maxLat).toBeLessThanOrEqual(14.5)
    }
    expect(paddedStateBox('Lagos')).toEqual({
      minLng: 2.656,
      minLat: 6.3167,
      maxLng: 4.4009,
      maxLat: 6.7468,
    })
  })
})
