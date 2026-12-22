import type { FileKind } from '@vento/shared'

// An image's width and height from its header, without a dependency (plan §2, brand logos): PNG from the
// IHDR chunk, JPEG from the first start-of-frame segment. Every read is bounds-checked and the
// walk never throws; anything it can't read is null, which callers treat as refused.

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

type Size = { width: number; height: number }

function pngSize(bytes: Uint8Array): Size | null {
  // Signature (8), IHDR length (4), "IHDR" (4), then width as a 32-bit big-endian number.
  if (bytes.length < 24 || !PNG_SIGNATURE.every((b, i) => bytes[i] === b)) return null
  const ihdr = String.fromCharCode(...bytes.subarray(12, 16))
  if (ihdr !== 'IHDR') return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  return width > 0 && height > 0 ? { width, height } : null
}

/** SOF0–SOF15 except DHT (C4), JPG (C8) and DAC (CC): the markers that carry the frame size. */
const isStartOfFrame = (marker: number) =>
  marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc

function jpegSize(bytes: Uint8Array): Size | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  let at = 2
  while (at + 3 < bytes.length) {
    if (bytes[at] !== 0xff) return null
    const marker = bytes[at + 1] ?? 0
    // Fill bytes before a marker.
    if (marker === 0xff) {
      at += 1
      continue
    }
    // Standalone markers have no length; a scan or the end before a frame means no size.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2
      continue
    }
    if (marker === 0xd9 || marker === 0xda) return null
    const length = ((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0)
    if (length < 2 || at + 2 + length > bytes.length) return null
    if (isStartOfFrame(marker)) {
      // Length (2), precision (1), height (2), width (2).
      if (length < 7) return null
      const height = ((bytes[at + 5] ?? 0) << 8) | (bytes[at + 6] ?? 0)
      const width = ((bytes[at + 7] ?? 0) << 8) | (bytes[at + 8] ?? 0)
      return width > 0 && height > 0 ? { width, height } : null
    }
    at += 2 + length
  }
  return null
}

/** The image's size in pixels, or null when the header can't be read. */
export function imageSize(kind: FileKind, bytes: Uint8Array): Size | null {
  if (kind === 'png') return pngSize(bytes)
  if (kind === 'jpeg') return jpegSize(bytes)
  return null
}

/** The image's width in pixels, or null when the header can't be read. */
export function imageWidth(kind: FileKind, bytes: Uint8Array): number | null {
  return imageSize(kind, bytes)?.width ?? null
}
