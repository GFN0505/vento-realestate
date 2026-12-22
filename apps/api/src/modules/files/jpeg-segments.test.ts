import { describe, expect, it } from 'vitest'
import { sampleJpeg } from '@/db/sample-files'
import { jpegMetadataProblem, walkJpeg } from './jpeg-segments'

const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0))

const segment = (marker: number, body: number[]) => {
  const length = body.length + 2
  return [0xff, marker, length >> 8, length & 0xff, ...body]
}

/** The canvas JPEG with an extra segment right after SOI, as a camera writes Exif. */
function withSegment(jpeg: Uint8Array, marker: number, body: number[]): Uint8Array {
  return new Uint8Array([0xff, 0xd8, ...segment(marker, body), ...jpeg.subarray(2)])
}

/** The canvas JPEG with a segment after its scan, just before EOI. */
function afterScan(jpeg: Uint8Array, bytes: number[]): Uint8Array {
  return new Uint8Array([...jpeg.subarray(0, jpeg.length - 2), ...bytes, 0xff, 0xd9])
}

const canvas = sampleJpeg([120, 90, 60], 16, 16)
const SOS_AT = canvas.findIndex((b, i) => b === 0xff && canvas[i + 1] === 0xda)
const SCAN_HEADER = [0xff, 0xda, 0, 12, 3, 1, 0, 2, 0, 3, 0, 0, 63, 0]

/** A small deterministic generator, so a failing fuzz case can be replayed. */
function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    return state
  }
}

describe('walkJpeg', () => {
  it('walks a canvas JPEG start to end: JFIF, tables, frame, Huffman, scan, EOI', () => {
    const walk = walkJpeg(canvas)
    expect(walk.ok && walk.segments.map((s) => s.marker)).toEqual([
      0xe0, 0xdb, 0xc0, 0xc4, 0xc4, 0xda, 0xd9,
    ])
    expect(jpegMetadataProblem(canvas)).toBeNull()
  })

  it('walks a second scan, stuffed bytes, restart markers and fill bytes inside a scan', () => {
    const scanData = [0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0xff, 0xff, 0xd1, 0x78]
    const file = afterScan(canvas, [...SCAN_HEADER, ...scanData])
    const walk = walkJpeg(file)
    expect(walk.ok && walk.segments.filter((s) => s.marker === 0xda)).toHaveLength(2)
    expect(jpegMetadataProblem(file)).toBeNull()
  })
})

describe('jpegMetadataProblem', () => {
  it('finds Exif and XMP (APP1), IPTC (APP13) and a comment (COM) in the header', () => {
    const exif = withSegment(canvas, 0xe1, [...ascii('Exif'), 0, 0, 0x4d, 0x4d, 0, 0x2a])
    const xmp = withSegment(canvas, 0xe1, [...ascii('http://ns.adobe.com/xap/1.0/'), 0])
    const iptc = withSegment(canvas, 0xed, [...ascii('Photoshop 3.0'), 0])
    const comment = withSegment(canvas, 0xfe, ascii('Lekki, 6.4698 3.5852'))
    for (const file of [exif, xmp, iptc, comment])
      expect(jpegMetadataProblem(file)).toBe('metadata')
  })

  it('finds Exif, XMP and comments after the first scan', () => {
    const exif = afterScan(canvas, segment(0xe1, [...ascii('Exif'), 0, 0]))
    const iptc = afterScan(canvas, segment(0xed, ascii('Photoshop 3.0')))
    const comment = afterScan(canvas, segment(0xfe, ascii('hidden')))
    const secondScan = afterScan(canvas, [...SCAN_HEADER, 0x11, ...segment(0xe1, ascii('Exif'))])
    for (const file of [exif, iptc, comment, secondScan]) {
      expect(jpegMetadataProblem(file)).toBe('metadata')
    }
  })

  it('refuses a multi-picture index (APP2 MPF), but not an ICC profile (APP2)', () => {
    const mpf = withSegment(canvas, 0xe2, [...ascii('MPF'), 0, 0x4d, 0x4d, 0, 0x2a])
    expect(jpegMetadataProblem(mpf)).toBe('metadata')
    const icc = withSegment(canvas, 0xe2, [...ascii('ICC_PROFILE'), 0, 1, 1])
    expect(jpegMetadataProblem(icc)).toBeNull()
  })

  it('refuses any byte after the end of the image: a second picture, Exif or one zero', () => {
    const secondPicture = new Uint8Array([...canvas, ...canvas])
    const exifTail = new Uint8Array([...canvas, ...ascii('Exif'), 0, 0])
    const oneByte = new Uint8Array([...canvas, 0])
    for (const file of [secondPicture, exifTail, oneByte]) {
      expect(jpegMetadataProblem(file)).toBe('metadata')
    }
  })

  it('reads broken files as unreadable', () => {
    const broken = canvas.slice()
    broken[2] = 0x00
    const shortLength = withSegment(canvas, 0xe0, [])
    shortLength[5] = 1 // a length of 1 can't hold itself
    const pastEnd = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xff, 0, 0])
    const cases = [
      canvas.subarray(0, 40), // truncated header
      canvas.subarray(0, canvas.length - 2), // no EOI
      canvas.subarray(0, canvas.length - 1), // half an EOI
      broken,
      shortLength,
      pastEnd,
      new Uint8Array([0x89, 0x50, 0x4e, 0x47]), // a PNG
      new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), // no scan before the end
      new Uint8Array([0xff, 0xd8, 0xff, 0xd8, 0xff, 0xd9]), // an image inside the image
      new Uint8Array([0xff, 0xd8, 0xff, 0x00, 0xff, 0xd9]), // a stuffed byte outside a scan
      new Uint8Array([...canvas.subarray(0, SOS_AT + 14), 1, 2, 3]), // a scan that never ends
      new Uint8Array(0),
      new Uint8Array([0xff]),
    ]
    for (const file of cases) expect(jpegMetadataProblem(file)).toBe('unreadable')
  })

  it('never throws on mutated, truncated or random input', () => {
    const next = random(0x5eed)
    for (let i = 0; i < 3000; i++) {
      const file = canvas.slice(0, 2 + (next() % (canvas.length - 1)))
      for (let flips = next() % 6; flips > 0; flips--) {
        file[next() % file.length] = next() % 3 === 0 ? 0xff : next() & 0xff
      }
      expect(['metadata', 'unreadable', null]).toContain(jpegMetadataProblem(file))
    }
  })

  it('stays linear on 4 MiB adversarial scans: stuffed bytes, fill bytes, tiny segments', () => {
    const size = 4 * 1024 * 1024
    const stuffed = new Uint8Array(size).fill(0xff)
    for (let i = 1; i < size; i += 2) stuffed[i] = 0x00
    const fill = new Uint8Array(size).fill(0xff)
    const tiny = new Uint8Array(size)
    for (let i = 0; i + 3 < size; i += 4) tiny.set([0xff, 0xe0, 0, 2], i)
    const started = performance.now()
    for (const file of [scanOf(stuffed), scanOf(fill), headerOf(tiny), stuffed, fill, tiny]) {
      expect(['metadata', 'unreadable', null]).toContain(jpegMetadataProblem(file))
    }
    expect(jpegMetadataProblem(scanOf(stuffed))).toBeNull()
    // A million header segments is no photo: refused past MAX_HEADER_SEGMENTS, never listed.
    expect(jpegMetadataProblem(headerOf(tiny))).toBe('unreadable')
    expect(performance.now() - started).toBeLessThan(2000)
  })
})

/** The canvas header and scan header, then `body` as the scan, then EOI. */
function scanOf(body: Uint8Array): Uint8Array {
  const head = canvas.subarray(0, SOS_AT + 14)
  const out = new Uint8Array(head.length + body.length + 2)
  out.set(head)
  out.set(body, head.length)
  out.set([0xff, 0xd9], head.length + body.length)
  return out
}

/** SOI, then `body` as header segments, then the canvas from its first segment on. */
function headerOf(body: Uint8Array): Uint8Array {
  const out = new Uint8Array(2 + body.length + canvas.length - 2)
  out.set([0xff, 0xd8])
  out.set(body, 2)
  out.set(canvas.subarray(2), 2 + body.length)
  return out
}
