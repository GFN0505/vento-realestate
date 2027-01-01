// A PNG from outside (a buyer's bank receipt, B3b) keeps only the chunks that draw the picture: a
// phone's screenshot can carry its location in `eXIf`, and text chunks (`tEXt`, `zTXt`, `iTXt`,
// XMP) can carry anything. Everything not on the list goes, unknown chunks and animation frames
// included (the first frame is the image). The bytes kept are copied as they are, CRCs included.
// A file whose chunks don't add up is unreadable: null.

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/**
 * The chunks that make the image and its colours; nothing that names a person or a place. Not
 * `iCCP` (review R8): its profile name and compressed body are free text; `sRGB` and `gAMA`
 * still carry the colours a phone writes.
 */
const KEPT = new Set([
  'IHDR',
  'PLTE',
  'IDAT',
  'IEND',
  'tRNS',
  'gAMA',
  'cHRM',
  'sRGB',
  'sBIT',
  'pHYs',
  'bKGD',
])

export function stripPngMetadata(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length < SIGNATURE.length || SIGNATURE.some((b, i) => bytes[i] !== b)) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const kept: Uint8Array[] = [bytes.subarray(0, SIGNATURE.length)]
  let at = SIGNATURE.length
  let first = true
  while (at + 12 <= bytes.length) {
    const length = view.getUint32(at)
    const end = at + 12 + length
    if (end > bytes.length) return null
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8))
    if (!/^[A-Za-z]{4}$/.test(type) || (first && type !== 'IHDR')) return null
    first = false
    if (KEPT.has(type)) kept.push(bytes.subarray(at, end))
    at = end
    if (type === 'IEND') return concat(kept)
  }
  return null
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}
