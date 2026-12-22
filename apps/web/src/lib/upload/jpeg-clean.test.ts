import { describe, expect, it } from 'vitest'
import { exifSegment, JFIF, jpeg, segment } from './jpeg.test-helpers'
import { cleanJpeg, isMetadataSegment, jpegSegments } from './jpeg-clean'

// The server's rule (decision 0032), checked with the same walk: no APP1, APP13, COM or MPF,
// and nothing after the end of the image.
function carriesMetadata(bytes: Uint8Array): boolean {
  const walk = jpegSegments(bytes)
  if (!walk) return true
  return walk.end !== bytes.length || walk.segments.some((s) => isMetadataSegment(bytes, s))
}

const xmp = segment(
  0xe1,
  [...'http://ns.adobe.com/xap/1.0/'].map((c) => c.charCodeAt(0)),
)
const iptc = segment(0xed, [1, 2, 3])
const comment = segment(
  0xfe,
  [...'Shot on phone'].map((c) => c.charCodeAt(0)),
)
const mpf = segment(0xe2, [0x4d, 0x50, 0x46, 0x00, 1, 2])

describe('cleanJpeg', () => {
  it('leaves a clean canvas JPEG as it is', () => {
    const file = jpeg([JFIF])
    expect(cleanJpeg(file)).toBe(file)
  })

  it('drops Exif, XMP, IPTC, comments and a multi-picture index', () => {
    const file = jpeg([
      JFIF,
      exifSegment(true, { date: '2026:11:28 08:14:03' }),
      xmp,
      iptc,
      comment,
      mpf,
    ])
    expect(carriesMetadata(file)).toBe(true)
    const cleaned = cleanJpeg(file)
    expect(cleaned && carriesMetadata(cleaned)).toBe(false)
    expect(cleaned?.length).toBe(jpeg([JFIF]).length)
  })

  it('cuts anything after the end of the image', () => {
    const cleaned = cleanJpeg(jpeg([JFIF], [0xff, 0xd8, 1, 2, 3]))
    expect(cleaned && carriesMetadata(cleaned)).toBe(false)
  })

  it('answers null for a file it cannot read', () => {
    expect(cleanJpeg(new Uint8Array([0xff, 0xd8, 0xff]))).toBeNull()
    expect(cleanJpeg(jpeg([JFIF]).slice(0, 20))).toBeNull()
  })
})
