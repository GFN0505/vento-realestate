import { describe, expect, it } from 'vitest'
import { parsePastedBeacons } from './beacon-paste'

const plot22 = [
  { label: 'SC/LA 4410', easting: '541208.42', northing: '712880.15' },
  { label: 'SC/LA 4411', easting: '541512.80', northing: '712901.33' },
  { label: 'SC/LA 4412', easting: '541590.17', northing: '712701.08' },
]

describe('parsePastedBeacons', () => {
  it('reads Excel’s tab-separated copy with a header', () => {
    const text =
      'Beacon\tEasting (m)\tNorthing (m)\nSC/LA 4410\t541208.42\t712880.15\nSC/LA 4411\t541512.80\t712901.33\nSC/LA 4412\t541590.17\t712701.08\n'
    expect(parsePastedBeacons(text)).toEqual({ beacons: plot22, errors: [] })
  })

  it('reads semicolons and quoted CSV with thousands separators', () => {
    const semi =
      'SC/LA 4410;541208.42;712880.15\nSC/LA 4411;541512.80;712901.33\nSC/LA 4412;541590.17;712701.08'
    expect(parsePastedBeacons(semi).beacons).toEqual(plot22)
    const csv =
      'Point,E,N\n"SC/LA 4410","541,208.42","712,880.15"\n"SC/LA 4411","541,512.80","712,901.33"\n"SC/LA 4412","541,590.17","712,701.08"'
    expect(parsePastedBeacons(csv).beacons).toEqual(plot22)
  })

  it('takes thousands separators, spaces, non-breaking spaces, CRLF and blank lines', () => {
    const text =
      'SC/LA 4410\t541,208.42\t712 880.15\r\n\r\nSC/LA 4411\t541 512.80\t712901.33\r\nSC/LA 4412\t 541590.17 \t712 701.08\r\n'
    expect(parsePastedBeacons(text)).toEqual({ beacons: plot22, errors: [] })
  })

  it('maps a northing-first table by its header and ignores extra columns', () => {
    const text =
      'Pillar\tNorthing\tEasting\tSide (m)\tBearing\nSC/LA 4410\t712880.15\t541208.42\t305.1\t86°\nSC/LA 4411\t712901.33\t541512.80\t214.7\t159°\nSC/LA 4412\t712701.08\t541590.17\t202.1\t203°'
    expect(parsePastedBeacons(text).beacons).toEqual(plot22)
  })

  it('reads X and Y headers, and ID for the label', () => {
    const text = 'ID\tX\tY\nSC/LA 4410\t541208.42\t712880.15'
    expect(parsePastedBeacons(text).beacons).toEqual([plot22[0]])
  })

  it('reads two columns as easting and northing without labels', () => {
    expect(parsePastedBeacons('541208.42\t712880.15\n541512.80\t712901.33').beacons).toEqual([
      { label: null, easting: '541208.42', northing: '712880.15' },
      { label: null, easting: '541512.80', northing: '712901.33' },
    ])
  })

  it('drops a closing repeat of the first beacon', () => {
    const text = `${plot22.map((p) => `${p.label}\t${p.easting}\t${p.northing}`).join('\n')}\nSC/LA 4410\t541208.42\t712880.15`
    expect(parsePastedBeacons(text).beacons).toEqual(plot22)
  })

  it('says what is wrong on each row, numbered as pasted', () => {
    const text =
      'Beacon\tEasting\tNorthing\nSC/LA 4410\t541208.42\t712880.15\nSC/LA 4411\t541512.80\tabc\nSC/LA 4412\t\t712701.08\nSC/LA 4413\t541404.6612\t712620.92'
    expect(parsePastedBeacons(text)).toEqual({
      beacons: [plot22[0]],
      errors: [
        "Row 3: the northing isn't a number.",
        'Row 4: the easting is missing.',
        'Row 5: the easting has more than 3 decimal places.',
      ],
    })
  })

  it('asks for both numbers when a row without a header has only one', () => {
    const text = 'SC/LA 4410\t541208.42\t712880.15\nSC/LA 4411\t541512.80\n712701.08'
    expect(parsePastedBeacons(text).errors).toEqual([
      'Row 2: add an easting and a northing.',
      'Row 3: add an easting and a northing.',
    ])
  })

  it('returns nothing for empty text', () => {
    expect(parsePastedBeacons(' \n\n')).toEqual({ beacons: [], errors: [] })
  })
})
