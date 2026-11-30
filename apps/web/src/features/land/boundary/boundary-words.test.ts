import { HIDDEN_OVERLAP_MESSAGE } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  accuracyLine,
  areaText,
  outsideStateLine,
  overlapLine,
  resultLine,
  savedOverlapNote,
  setByLine,
} from './boundary-words'

const overlap = (name: string, overlapSqm: string | null) => ({
  parcelId: '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
  name,
  reference: 'P-0009',
  overlapSqm,
  sameSystem: true,
})

describe('the area check’s line', () => {
  it('says it matches the survey plan within 1%', () => {
    const line = resultLine('41790.07', 5, {
      against: 'survey_plan',
      targetSqm: '42000.00',
      differencePercent: '0.5',
      withinTolerance: true,
    })
    expect(line).toEqual({
      tone: 'match',
      text: '4.18 ha worked out from 5 beacons · 4.20 ha on the survey plan · 0.5% difference · Matches the survey plan',
    })
  })

  it('warns in amber when it is more than 1% out, saying more or less', () => {
    expect(
      resultLine('41790.07', 5, {
        against: 'survey_plan',
        targetSqm: '40500.00',
        differencePercent: '3.2',
        withinTolerance: false,
      }),
    ).toEqual({
      tone: 'warning',
      text: '4.18 ha from the beacons is 3.2% more than the 4.05 ha on the survey plan. Check the beacons and the coordinate system.',
    })
    expect(
      resultLine('11300.16', 4, {
        against: 'size',
        targetSqm: '11600.00',
        differencePercent: '2.6',
        withinTolerance: false,
      }).text,
    ).toBe(
      "1.13 ha from the beacons is 2.6% less than this parcel's size, 1.16 ha. Check the beacons and the coordinate system.",
    )
  })

  it('names the parcel’s size when that is what it was compared with', () => {
    expect(
      resultLine('41790.07', 5, {
        against: 'size',
        targetSqm: '42000.00',
        differencePercent: '0.5',
        withinTolerance: true,
      }).text,
    ).toBe(
      "4.18 ha worked out from 5 beacons · 4.20 ha, this parcel's size · 0.5% difference · Matches this parcel's size",
    )
  })

  it('reads small areas in m², where hectares would round them away', () => {
    expect(areaText('450.40')).toBe('450 m²')
    expect(areaText('1200.00')).toBe('0.12 ha')
    expect(resultLine('900.00', 1, null)).toEqual({
      tone: 'plain',
      text: '900 m² worked out from 1 beacon',
    })
  })
})

describe('overlap and placement warnings', () => {
  it('says how much it overlaps, or that it may when it couldn’t be measured', () => {
    expect(overlapLine(overlap('Victoria Gardens tract', '1200.00'))).toBe(
      'Overlaps Victoria Gardens tract by about 0.12 ha. Check both survey plans.',
    )
    expect(overlapLine(overlap('Victoria Gardens tract', null))).toBe(
      'May overlap Victoria Gardens tract. Check both survey plans.',
    )
  })

  it('says the FCT, not "FCT"', () => {
    expect(outsideStateLine('FCT')).toMatch(/^These beacons aren't in the FCT\./)
    expect(outsideStateLine('Lagos')).toMatch(/^These beacons aren't in Lagos\./)
  })

  it('gives the save toast one line about what it overlaps, never a hidden parcel’s name', () => {
    const none = { overlaps: [], hiddenOverlap: false, moreOverlaps: false }
    expect(savedOverlapNote(none)).toBeNull()
    expect(
      savedOverlapNote({ ...none, overlaps: [overlap('Admiralty Way plot', '4650.00')] }),
    ).toBe('It overlaps Admiralty Way plot by about 0.47 ha. Check both survey plans.')
    expect(
      savedOverlapNote({ ...none, overlaps: [overlap('A', '20.00'), overlap('B', null)] }),
    ).toBe('It overlaps 2 parcels. Check both survey plans.')
    expect(savedOverlapNote({ ...none, hiddenOverlap: true })).toBe(HIDDEN_OVERLAP_MESSAGE)
  })
})

describe('the Boundary tab’s lines', () => {
  it('says how closely the map shows it, and that the beacons are the legal boundary', () => {
    expect(accuracyLine({ label: 'Minna / UTM zone 31N', accuracyM: '15.00' })).toBe(
      'Minna / UTM zone 31N · shown on the map to within about 15 m; the beacons are the legal boundary',
    )
    expect(accuracyLine({ label: 'WGS 84 / UTM zone 31N', accuracyM: '0.00' })).toBe(
      'WGS 84 / UTM zone 31N · the beacons are the legal boundary',
    )
  })

  it('says who set it and when, in Lagos time', () => {
    expect(setByLine('Ngozi Adeyemi', '2026-12-12T09:30:00.000Z')).toBe(
      'Set by Ngozi Adeyemi · 12 Dec 2026',
    )
  })
})
