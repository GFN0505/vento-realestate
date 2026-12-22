// A JPEG's segments, read without a dependency (decision 0032). Site photos are re-encoded on
// the phone, which writes no camera metadata; a file that still carries Exif or XMP (APP1), IPTC
// (APP13), a comment (COM) or a multi-picture index (APP2 "MPF", whose secondary images sit after
// the first one) skipped that step, so the server refuses it. The whole file is walked: header
// segments by their lengths, scans byte by byte to the next marker, and nothing may follow the
// end-of-image marker, so metadata can't hide after a scan or after the image. One pass, each
// byte looked at a bounded number of times, and every read is bounds-checked.

const SOI = 0xd8
const EOI = 0xd9
const SOS = 0xda
const APP1 = 0xe1
const APP2 = 0xe2
const APP13 = 0xed
const COM = 0xfe

export type JpegSegment = { marker: number; offset: number; length: number }

export type JpegWalk =
  /** Every segment in file order, SOI excluded, ending with EOI at the last two bytes. */
  | { ok: true; segments: JpegSegment[] }
  /** A readable image with bytes after its end: its segments and where the image stops. */
  | { ok: false; trailing: true; segments: JpegSegment[]; end: number }
  /** Not a JPEG, a broken or truncated segment, no scan, or no end. */
  | { ok: false; trailing?: undefined }

/** Markers with no length field: TEM and RST0–RST7. Only meaningful inside a scan. */
const standalone = (marker: number) => marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)

/**
 * Segments a real photo has: a dozen before its first scan, a few dozen more for a progressive
 * one. Past these a file is refused, so a hostile one (10 MB of empty segments) costs a bounded
 * list, never millions of objects (security review: one file made 500+ MB of segment records).
 */
export const MAX_HEADER_SEGMENTS = 512
export const MAX_SEGMENTS = 2048

/** Inside a scan: a stuffed 0xFF00, a restart marker, or fill bytes don't end it. */
const continuesScan = (next: number) =>
  next === 0x00 || next === 0xff || (next >= 0xd0 && next <= 0xd7)

/** The end of the scan that starts at `from`: the offset of the marker after it, or -1. */
function scanEnd(bytes: Uint8Array, from: number): number {
  let at = from
  while (at < bytes.length) {
    const ff = bytes.indexOf(0xff, at)
    if (ff < 0 || ff + 1 >= bytes.length) return -1
    const next = bytes[ff + 1] ?? 0
    // A fill byte is looked at again as the start of the marker it pads.
    if (!continuesScan(next)) return ff
    at = next === 0xff ? ff + 1 : ff + 2
  }
  return -1
}

/**
 * Walks the whole file: SOI, segments by their lengths, each scan to its next marker, and EOI as
 * the last two bytes. Linear in the file's length; never throws on any input.
 */
export function walkJpeg(bytes: Uint8Array): JpegWalk {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== SOI) return { ok: false }
  const segments: JpegSegment[] = []
  let sawScan = false
  let at = 2
  while (at + 1 < bytes.length) {
    if (bytes[at] !== 0xff) return { ok: false }
    const marker = bytes[at + 1] ?? 0
    if (marker === 0xff) {
      at += 1
      continue
    }
    if (marker === EOI) {
      if (!sawScan) return { ok: false }
      segments.push({ marker, offset: at, length: 0 })
      return at + 2 === bytes.length
        ? { ok: true, segments }
        : { ok: false, trailing: true, segments, end: at + 2 }
    }
    // A second SOI outside a scan is an image inside the image; a restart or TEM marker outside
    // a scan means nothing (scanEnd steps over the ones inside), so it's refused, not listed.
    if (marker === SOI || marker === 0x00 || standalone(marker)) return { ok: false }
    if (segments.length >= (sawScan ? MAX_SEGMENTS : MAX_HEADER_SEGMENTS)) return { ok: false }
    if (at + 3 >= bytes.length) return { ok: false }
    const length = ((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0)
    if (length < 2 || at + 2 + length > bytes.length) return { ok: false }
    segments.push({ marker, offset: at, length })
    at += 2 + length
    if (marker === SOS) {
      sawScan = true
      at = scanEnd(bytes, at)
      if (at < 0) return { ok: false }
    }
  }
  return { ok: false }
}

const MPF_ID = [0x4d, 0x50, 0x46, 0x00] // "MPF\0"

/** An APP2 segment whose identifier is "MPF\0" (a multi-picture index). */
function isMpf(bytes: Uint8Array, s: JpegSegment): boolean {
  if (s.marker !== APP2 || s.length < 2 + MPF_ID.length) return false
  return MPF_ID.every((b, i) => bytes[s.offset + 4 + i] === b)
}

function carriesMetadata(bytes: Uint8Array, s: JpegSegment): boolean {
  return s.marker === APP1 || s.marker === APP13 || s.marker === COM || isMpf(bytes, s)
}

/**
 * Why a site photo can't be kept: `metadata` when it carries Exif, XMP, IPTC, a comment, a
 * multi-picture index, or anything after its end; `unreadable` when it can't be walked from
 * start to end. null when it is a clean JPEG. Give it the whole file.
 */
export function jpegMetadataProblem(bytes: Uint8Array): 'metadata' | 'unreadable' | null {
  const walk = walkJpeg(bytes)
  if (!walk.ok) return walk.trailing ? 'metadata' : 'unreadable'
  return walk.segments.some((s) => carriesMetadata(bytes, s)) ? 'metadata' : null
}
