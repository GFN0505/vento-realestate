// A JPEG's size as it will be shown (decision 0032): the frame header's width and height, swapped
// when the camera's Exif orientation turns the picture a quarter turn. Read from the start of
// the file only, so a 12-megapixel photo can be decoded straight to 1,600 px instead of in full.
// Every read is bounds-checked; anything unreadable gives null (decode as is).

export type Frame = { width: number; height: number }

const TAG_ORIENTATION = 0x0112

// Start-of-frame markers: C0–CF except DHT (C4), JPG (C8) and DAC (CC).
const isFrame = (m: number) => m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc

function orientationAt(view: DataView, base: number): number | null {
  if (base + 8 > view.byteLength) return null
  const order = view.getUint16(base)
  if (order !== 0x4949 && order !== 0x4d4d) return null
  const little = order === 0x4949
  const ifd = base + view.getUint32(base + 4, little)
  if (ifd + 2 > view.byteLength) return null
  const count = view.getUint16(ifd, little)
  for (let i = 0; i < Math.min(count, 500); i++) {
    const at = ifd + 2 + i * 12
    if (at + 10 > view.byteLength) return null
    if (view.getUint16(at, little) === TAG_ORIENTATION) return view.getUint16(at + 8, little)
  }
  return null
}

export function jpegFrame(bytes: ArrayBuffer): Frame | null {
  const view = new DataView(bytes)
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return null
  let orientation = 1
  let at = 2
  while (at + 4 <= view.byteLength) {
    if (view.getUint8(at) !== 0xff) return null
    const marker = view.getUint8(at + 1)
    if (marker === 0xff) {
      at += 1
      continue
    }
    // The image data or its end came first: no frame header to read.
    if (marker === 0xda || marker === 0xd9) return null
    const length = view.getUint16(at + 2)
    if (length < 2) return null
    const exif =
      marker === 0xe1 && at + 10 <= view.byteLength && view.getUint32(at + 4) === 0x45786966
    if (exif) orientation = orientationAt(view, at + 10) ?? 1
    if (isFrame(marker)) {
      if (at + 9 > view.byteLength) return null
      const height = view.getUint16(at + 5)
      const width = view.getUint16(at + 7)
      if (width === 0 || height === 0) return null
      return orientation >= 5 && orientation <= 8
        ? { width: height, height: width }
        : { width, height }
    }
    at += 2 + length
  }
  return null
}
