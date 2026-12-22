// The last step before a site photo is kept on the phone (decision 0032): whatever the browser's
// encoder wrote, drop every segment the server refuses (Exif or XMP in APP1, IPTC in APP13, a
// comment, a multi-picture index in APP2 "MPF") and anything after the end-of-image marker.
// Canvas encoders write none of these today; this keeps a browser that starts to from turning
// every photo into "Send without this photo". The walk matches the server's
// (apps/api/src/modules/files/jpeg-segments.ts).

const SOI = 0xd8
const EOI = 0xd9
const SOS = 0xda
const APP1 = 0xe1
const APP2 = 0xe2
const APP13 = 0xed
const COM = 0xfe
const MPF_ID = [0x4d, 0x50, 0x46, 0x00]

type Segment = { marker: number; offset: number; length: number }

const standalone = (m: number) => m === 0x01 || (m >= 0xd0 && m <= 0xd7)
const continuesScan = (n: number) => n === 0x00 || n === 0xff || (n >= 0xd0 && n <= 0xd7)

function scanEnd(bytes: Uint8Array, from: number): number {
  let at = from
  while (at < bytes.length) {
    const ff = bytes.indexOf(0xff, at)
    if (ff < 0 || ff + 1 >= bytes.length) return -1
    const next = bytes[ff + 1] ?? 0
    if (!continuesScan(next)) return ff
    at = next === 0xff ? ff + 1 : ff + 2
  }
  return -1
}

/** The header segments and where the image ends (just after EOI), or null if unreadable. */
export function jpegSegments(bytes: Uint8Array): { segments: Segment[]; end: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== SOI) return null
  const segments: Segment[] = []
  let sawScan = false
  let at = 2
  while (at + 1 < bytes.length) {
    if (bytes[at] !== 0xff) return null
    const marker = bytes[at + 1] ?? 0
    if (marker === 0xff) {
      at += 1
      continue
    }
    if (marker === EOI) return sawScan ? { segments, end: at + 2 } : null
    if (marker === SOI || marker === 0x00) return null
    if (standalone(marker)) {
      at += 2
      continue
    }
    if (at + 3 >= bytes.length) return null
    const length = ((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0)
    if (length < 2 || at + 2 + length > bytes.length) return null
    segments.push({ marker, offset: at, length })
    at += 2 + length
    if (marker === SOS) {
      sawScan = true
      at = scanEnd(bytes, at)
      if (at < 0) return null
    }
  }
  return null
}

export function isMetadataSegment(bytes: Uint8Array, s: Segment): boolean {
  if (s.marker === APP1 || s.marker === APP13 || s.marker === COM) return true
  return (
    s.marker === APP2 &&
    s.length >= 2 + MPF_ID.length &&
    MPF_ID.every((b, i) => bytes[s.offset + 4 + i] === b)
  )
}

/** The same image without metadata segments or trailing bytes; null when it can't be read. */
export function cleanJpeg(bytes: Uint8Array): Uint8Array | null {
  const walk = jpegSegments(bytes)
  if (!walk) return null
  const drop = walk.segments.filter((s) => isMetadataSegment(bytes, s))
  if (drop.length === 0 && walk.end === bytes.length) return bytes
  const parts: Uint8Array[] = []
  let from = 0
  for (const s of drop) {
    parts.push(bytes.subarray(from, s.offset))
    from = s.offset + 2 + s.length
  }
  parts.push(bytes.subarray(from, walk.end))
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}
