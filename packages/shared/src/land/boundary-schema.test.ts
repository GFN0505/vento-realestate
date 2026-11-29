import { describe, expect, it } from 'vitest'
import { boundaryInput, surveyPlanSqm } from './boundary-schema'
import { createParcelInput } from './schema'

const SYSTEM = '019a0000-0000-7000-8000-000000000001'
const ENTITY = '019a0000-0000-7000-8000-000000000002'

const beacons = [
  { label: 'SC/LA 4410', easting: '541208.42', northing: '712880.15' },
  { label: 'SC/LA 4411', easting: '541512.80', northing: '712901.33' },
  { label: 'SC/LA 4412', easting: '541590.17', northing: '712701.08' },
  { label: 'SC/LA 4413', easting: '541404.66', northing: '712620.92' },
]

const messages = (input: unknown) => {
  const r = boundaryInput.safeParse(input)
  return r.success ? [] : r.error.issues.map((i) => [i.path.join('.'), i.message])
}

describe('boundaryInput', () => {
  it('accepts beacons, trims them, keeps blank labels as none and drops a closing repeat', () => {
    const parsed = boundaryInput.parse({
      coordinateSystemId: SYSTEM,
      beacons: [
        ...beacons.slice(0, 3),
        { label: '  ', easting: ' 541404.66 ', northing: '712620.92' },
        { label: 'SC/LA 4410', easting: '541208.42', northing: '712880.15' },
      ],
      surveyPlanArea: { value: '4.2', unit: 'ha' },
    })
    expect(parsed.beacons).toHaveLength(4)
    expect(parsed.beacons[3]).toEqual({ label: null, easting: '541404.66', northing: '712620.92' })
    expect(surveyPlanSqm(parsed.surveyPlanArea)).toBe('42000.00')
  })

  it('treats a missing survey plan area as none', () => {
    expect(boundaryInput.parse({ coordinateSystemId: SYSTEM, beacons }).surveyPlanArea).toBeNull()
  })

  it('explains a coordinate that isn’t metres', () => {
    expect(
      messages({
        coordinateSystemId: SYSTEM,
        beacons: [...beacons.slice(0, 3), { easting: '541,404.66', northing: '2000000' }],
      }),
    ).toEqual([
      ['beacons.3.easting', 'Enter the easting in metres, like 541208.42'],
      ['beacons.3.northing', 'Enter a northing between 0 and 2,000,000 m'],
    ])
  })

  it('puts ring problems on the row they name', () => {
    expect(
      messages({ coordinateSystemId: SYSTEM, beacons: [...beacons.slice(0, 3), beacons[1]] }),
    ).toEqual([['beacons.3.label', 'SC/LA 4411 is listed twice.']])
    expect(messages({ coordinateSystemId: SYSTEM, beacons: beacons.slice(0, 2) })).toEqual([
      ['beacons', 'Add at least 3 beacons.'],
    ])
  })

  it('refuses more than 200 beacons and a survey plan area of zero', () => {
    const many = Array.from({ length: 202 }, (_, i) => ({
      easting: String(500000 + i),
      northing: '700000',
    }))
    expect(messages({ coordinateSystemId: SYSTEM, beacons: many })[0]).toEqual([
      'beacons',
      'Use up to 200 beacons.',
    ])
    expect(
      messages({ coordinateSystemId: SYSTEM, beacons, surveyPlanArea: { value: '0', unit: 'ha' } }),
    ).toEqual([['surveyPlanArea.value', 'Enter an area above zero']])
  })
})

describe('createParcelInput with a boundary', () => {
  const parcel = {
    name: 'Plot 22, Folu Ayo',
    state: 'Lagos',
    lga: 'Ibeju-Lekki',
    size: { value: '4.2', unit: 'ha' },
    entityId: ENTITY,
  }

  it('takes Add parcel without a boundary, as before', () => {
    expect(createParcelInput.parse(parcel).boundary).toBeUndefined()
  })

  it('takes a boundary and checks its ring', () => {
    const ok = createParcelInput.parse({
      ...parcel,
      boundary: { coordinateSystemId: SYSTEM, beacons },
    })
    expect(ok.boundary?.beacons).toHaveLength(4)
    const bad = createParcelInput.safeParse({
      ...parcel,
      boundary: { coordinateSystemId: SYSTEM, beacons: beacons.slice(0, 2) },
    })
    expect(bad.success ? [] : bad.error.issues.map((i) => i.path.join('.'))).toEqual([
      'boundary.beacons',
    ])
  })
})
