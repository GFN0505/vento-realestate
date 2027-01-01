import { type JpegSegment, jpegMetadataProblem, walkJpeg } from './jpeg-segments'

// Server-side metadata stripping for photos that arrive from outside (Sales slice 4, decision
// 0047; three ways to get paid B3b): an application's ID photo or a buyer's bank receipt may come
// from a phone with no JavaScript, so nothing removed the camera's Exif (with its GPS position)
// before it left. Security review S-L1 of B3b: an allow-list, not a block-list. Only what draws
// the picture is kept: the JFIF header (APP0 "JFIF"), a colour profile (APP2 "ICC_PROFILE"),
// Adobe's colour transform (APP14 "Adobe"), quantisation, Huffman and arithmetic tables, the
// frame header (SOF*), restart interval, each scan with its data, and the end. Every other
// segment (Exif and XMP in APP1, IPTC, comments, APP3–APP13 and APP15 of any maker, the MPF
// index) and anything after the end-of-image marker is cut, using the one segment walk
// (jpeg-segments.ts), then the result is checked clean. Pixels are untouched: a photo whose
// rotation lived in Exif may show sideways to the reviewer (plan §14, risk 5, accepted).

const APP0 = 0xe0
const APP2 = 0xe2
const APP14 = 0xee
const DHT = 0xc4
const JPG = 0xc8
const DAC = 0xcc
const SOS = 0xda
const DQT = 0xdb
const DRI = 0xdd
const EOI = 0xd9

const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0))
const JFIF = ascii('JFIF\0')
const ICC = ascii('ICC_PROFILE\0')
const ADOBE = ascii('Adobe')

/** SOF0–SOF15 but DHT, JPG and DAC, which share the range. */
const isFrame = (m: number) => m >= 0xc0 && m <= 0xcf && m !== DHT && m !== JPG && m !== DAC

function startsWith(bytes: Uint8Array, s: JpegSegment, id: number[]): boolean {
  return s.length >= 2 + id.length && id.every((b, i) => bytes[s.offset + 4 + i] === b)
}

function isKept(bytes: Uint8Array, s: JpegSegment): boolean {
  const m = s.marker
  if (m === DQT || m === DHT || m === DAC || m === SOS || m === DRI || m === EOI) return true
  if (isFrame(m)) return true
  if (m === APP0) return startsWith(bytes, s, JFIF)
  if (m === APP2) return startsWith(bytes, s, ICC)
  if (m === APP14) return startsWith(bytes, s, ADOBE)
  return false
}

/**
 * The same image with only the segments above and no trailing bytes, checked clean; null when it can't be
 * read. One walk, linear in the file's length. A file that is already clean comes back as it was.
 */
export function stripJpegMetadata(bytes: Uint8Array): Uint8Array | null {
  const walk = walkJpeg(bytes)
  if (!walk.ok && !walk.trailing) return null
  const end = walk.ok ? bytes.length : walk.end
  const drop = walk.segments.filter((s) => !isKept(bytes, s))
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
