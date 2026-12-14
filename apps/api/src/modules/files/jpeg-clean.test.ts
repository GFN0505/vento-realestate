import { describe, expect, it } from 'vitest'
import { sampleJpeg } from '@/db/sample-files'
import { stripJpegMetadata } from './jpeg-clean'
import { jpegMetadataProblem } from './jpeg-segments'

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
