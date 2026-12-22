import { describe, expect, it } from 'vitest'
import { exifSegment, JFIF, jpeg } from '@/lib/upload/jpeg.test-helpers'
import { exifDateToIso, readExif } from './exif'

const buffer = (bytes: Uint8Array) => bytes.slice().buffer

describe('readExif', () => {
  it('reads the time with its offset and the place from an Android camera (little-endian)', () => {
    const file = jpeg([
      JFIF,
      exifSegment(true, {
        date: '2026:11:28 08:14:03',
        offset: '+01:00',
        lat: [6, 28, 11.28, 'N'],
        lng: [3, 35, 6.72, 'E'],
      }),
    ])
    const facts = readExif(buffer(file))
    expect(facts.takenAt).toBe('2026-11-28T07:14:03.000Z')
    expect(facts.location?.lat).toBeCloseTo(6.4698, 4)
    expect(facts.location?.lng).toBeCloseTo(3.5852, 4)
  })

  it('reads an iPhone photo (big-endian) south and west of the equator', () => {
    const file = jpeg([
      exifSegment(false, {
        date: '2026:11:28 08:14:03',
        lat: [1, 30, 0, 'S'],
        lng: [10, 0, 0, 'W'],
      }),
    ])
    const facts = readExif(buffer(file))
    expect(facts.location).toEqual({ lat: -1.5, lng: -10, accuracyM: null })
    expect(facts.takenAt).not.toBeNull()
  })

  it('gives nothing for a photo without Exif', () => {
    expect(readExif(buffer(jpeg([JFIF])))).toEqual({ takenAt: null, location: null })
  })

  it('gives nothing, without throwing, for a truncated file or something else', () => {
    const file = jpeg([exifSegment(true, { date: '2026:11:28 08:14:03' })])
    expect(readExif(buffer(file.slice(0, 30)))).toEqual({ takenAt: null, location: null })
    expect(readExif(new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer)).toEqual({
      takenAt: null,
      location: null,
    })
  })

  it('ignores a 0, 0 fix, which cameras write when they had none', () => {
    const file = jpeg([exifSegment(true, { lat: [0, 0, 0, 'N'], lng: [0, 0, 0, 'E'] })])
    expect(readExif(buffer(file)).location).toBeNull()
  })
})

describe('exifDateToIso', () => {
  it('refuses a date that is not one', () => {
    expect(exifDateToIso('0000:00:00 00:00:00', null)).toBeNull()
    expect(exifDateToIso('yesterday', null)).toBeNull()
  })
})
