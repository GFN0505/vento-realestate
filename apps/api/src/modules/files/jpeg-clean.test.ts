import { describe, expect, it } from 'vitest'
import { sampleJpeg } from '@/db/sample-files'
import { stripJpegMetadata } from './jpeg-clean'
import { jpegMetadataProblem, MAX_HEADER_SEGMENTS, walkJpeg } from './jpeg-segments'

const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0))

const segment = (marker: number, body: number[]) => {
  const length = body.length + 2
  return [0xff, marker, length >> 8, length & 0xff, ...body]
}

/** The canvas JPEG with camera segments right after SOI, as a phone writes Exif. */
function withSegments(jpeg: Uint8Array, ...segments: number[][]): Uint8Array {
  return new Uint8Array([0xff, 0xd8, ...segments.flat(), ...jpeg.subarray(2)])
}

const canvas = sampleJpeg([120, 90, 60], 16, 16)
const GPS = ascii('GPS 6.4698N 3.5852E Lekki')
const contains = (bytes: Uint8Array, needle: number[]) =>
  bytes.some((_, i) => needle.every((b, j) => bytes[i + j] === b))

describe('stripJpegMetadata', () => {
  it('drops Exif with its GPS position, XMP, IPTC, a comment and an MPF index', () => {
    const file = withSegments(
      canvas,
      segment(0xe1, [...ascii('Exif'), 0, 0, ...GPS]),
      segment(0xe1, [...ascii('http://ns.adobe.com/xap/1.0/'), 0]),
      segment(0xed, [...ascii('Photoshop 3.0'), 0]),
      segment(0xfe, ascii('taken at home')),
      segment(0xe2, [...ascii('MPF'), 0, 1, 2]),
    )
    expect(jpegMetadataProblem(file)).toBe('metadata')
    const clean = stripJpegMetadata(file)
    expect(clean && jpegMetadataProblem(clean)).toBeNull()
    expect(clean && contains(clean, GPS)).toBe(false)
    expect(clean).toEqual(canvas)
  })

  it('keeps only what draws the picture: APP3–APP12, APP15 and unknown identifiers go', () => {
    const icc = segment(0xe2, [...ascii('ICC_PROFILE'), 0, 1, 1, 9, 9])
    const file = withSegments(
      canvas,
      segment(0xeb, [...ascii('JP'), 0, ...GPS]), // APP11: JPEG XT / JUMBF boxes
      segment(0xec, [...ascii('Ducky'), 0, ...GPS]), // APP12: Photoshop "Save for web"
      segment(0xe3, GPS),
      segment(0xef, GPS),
      segment(0xe0, [...ascii('JFXX'), 0, ...GPS]), // APP0 that isn't JFIF
      segment(0xee, [...ascii('NotAdobe'), ...GPS]),
      icc,
    )
    const clean = stripJpegMetadata(file)
    expect(clean && contains(clean, GPS)).toBe(false)
    expect(clean).toEqual(withSegments(canvas, icc))
  })

  it('cuts anything after the end of the image', () => {
    const file = new Uint8Array([...canvas, ...GPS, 0xff, 0xd9])
    expect(stripJpegMetadata(file)).toEqual(canvas)
  })

  it('keeps a clean photo as it is and refuses what isn’t a JPEG', () => {
    expect(stripJpegMetadata(canvas)).toBe(canvas)
    expect(stripJpegMetadata(new Uint8Array(ascii('%PDF-1.7 not a photo')))).toBeNull()
    expect(stripJpegMetadata(canvas.subarray(0, canvas.length - 40))).toBeNull()
  })

  it('stays linear on a file full of end markers after the image', () => {
    const tail = new Uint8Array(2_000_000).fill(0xd9)
    const file = new Uint8Array([...canvas, ...tail])
    const started = performance.now()
    expect(stripJpegMetadata(file)).toEqual(canvas)
    expect(performance.now() - started).toBeLessThan(1000)
  })
})

describe('hostile JPEGs (security review: 10 MB of markers)', () => {
  const TEN_MB = 10 * 1024 * 1024
  const header = (unit: number[]) => {
    const out = new Uint8Array(TEN_MB)
    out.set([0xff, 0xd8])
    for (let at = 2; at + unit.length <= out.length; at += unit.length) out.set(unit, at)
    return out
  }

  it('refuses 10 MB of restart markers outside a scan without listing them', () => {
    const file = header([0xff, 0xd0])
    const before = process.memoryUsage().heapUsed
    expect(walkJpeg(file)).toEqual({ ok: false })
    expect(stripJpegMetadata(file)).toBeNull()
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(50 * 1024 * 1024)
  })

  it('refuses 10 MB of empty APP1 segments after 512, keeping the walk bounded', () => {
    const file = header([0xff, 0xe1, 0x00, 0x02])
    const before = process.memoryUsage().heapUsed
    expect(walkJpeg(file)).toEqual({ ok: false })
    expect(stripJpegMetadata(file)).toBeNull()
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(50 * 1024 * 1024)
  })

  it('still reads a photo with a few hundred header segments', () => {
    const many = Array.from({ length: 300 }, () => segment(0xe4, [1, 2]))
    const file = withSegments(canvas, ...many)
    expect(jpegMetadataProblem(file)).toBeNull()
    // APP4 isn't on the allow-list (B3b S-L1): a walkable file, cleaned to the picture.
    expect(stripJpegMetadata(file)).toEqual(canvas)
    const tooMany = withSegments(
      canvas,
      ...Array.from({ length: MAX_HEADER_SEGMENTS + 1 }, () => segment(0xe4, [1])),
    )
    expect(walkJpeg(tooMany)).toEqual({ ok: false })
  })
})
