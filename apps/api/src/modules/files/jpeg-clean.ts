import { type JpegSegment, jpegMetadataProblem, walkJpeg } from './jpeg-segments'

// Server-side metadata stripping for photos that arrive from outside (Sales slice 4, decision
// 0047): an application's ID photo may come from a phone with no JavaScript, so nothing removed
// the camera's Exif (with its GPS position) before it left. The same segments the web's
// `cleanJpeg` drops (Exif and XMP in APP1, IPTC in APP13, comments, the multi-picture index in
// APP2 "MPF") and anything after the end-of-image marker are cut here, using the one segment walk
// (jpeg-segments.ts), then the result is checked clean. Pixels are untouched: a photo whose
// rotation lived in Exif may show sideways to the reviewer (plan §14, risk 5, accepted).

const APP1 = 0xe1
const APP2 = 0xe2
const APP13 = 0xed
const COM = 0xfe
const EOI = 0xd9
const MPF_ID = [0x4d, 0x50, 0x46, 0x00]

function isMetadata(bytes: Uint8Array, s: JpegSegment): boolean {
  if (s.marker === APP1 || s.marker === APP13 || s.marker === COM) return true
  return (
    s.marker === APP2 &&
    s.length >= 2 + MPF_ID.length &&
    MPF_ID.every((b, i) => bytes[s.offset + 4 + i] === b)
  )
}

/**
 * The same image without metadata segments or trailing bytes, checked clean; null when it can't be
 * read. One walk, linear in the file's length. A file that is already clean comes back as it was.
 */
export function stripJpegMetadata(bytes: Uint8Array): Uint8Array | null {
  const walk = walkJpeg(bytes)
  if (!walk.ok && !walk.trailing) return null
  const end = walk.ok ? bytes.length : walk.end
  const drop = walk.segments.filter((s) => s.marker !== EOI && isMetadata(bytes, s))
  if (drop.length === 0 && end === bytes.length) return bytes
  // Copied span by span into one buffer sized up front: no list of slices to hold.
  const removed = drop.reduce((n, s) => n + 2 + s.length, 0)
  const out = new Uint8Array(end - removed)
  let from = 0
  let at = 0
  for (const s of drop) {
    out.set(bytes.subarray(from, s.offset), at)
    at += s.offset - from
    from = s.offset + 2 + s.length
  }
  out.set(bytes.subarray(from, end), at)
  return jpegMetadataProblem(out) === null ? out : null
}
