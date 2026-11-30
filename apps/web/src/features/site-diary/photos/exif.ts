// Reads only what decision 0032 keeps from a camera photo: where (GPS) and when
// (DateTimeOriginal with its offset). Everything else in the file is ignored, and the re-encode
// that follows writes none of it. Hand-written so the diary chunk carries no EXIF library; every
// read is bounds-checked and nothing here throws on a broken file.

export type ExifFacts = {
  /** ISO instant; null when the camera didn't record one. */
  takenAt: string | null
  location: { lat: number; lng: number; accuracyM: number | null } | null
}

const NONE: ExifFacts = { takenAt: null, location: null }

const TAG_EXIF_IFD = 0x8769
const TAG_GPS_IFD = 0x8825
const TAG_DATE_ORIGINAL = 0x9003
const TAG_OFFSET_ORIGINAL = 0x9011
const GPS_LAT_REF = 0x0001
const GPS_LAT = 0x0002
const GPS_LNG_REF = 0x0003
const GPS_LNG = 0x0004
const GPS_ACCURACY = 0x001f

type Reader = {
  view: DataView
  little: boolean
  /** Offset of the TIFF header inside the view: IFD offsets count from here. */
  base: number
}

const u16 = (r: Reader, at: number) =>
  at + 2 <= r.view.byteLength ? r.view.getUint16(at, r.little) : null
const u32 = (r: Reader, at: number) =>
  at + 4 <= r.view.byteLength ? r.view.getUint32(at, r.little) : null

type Entry = { type: number; count: number; valueAt: number }

/** An IFD's entries by tag. Values longer than 4 bytes live at an offset from the TIFF header. */
function readIfd(r: Reader, offset: number): Map<number, Entry> {
  const entries = new Map<number, Entry>()
  const start = r.base + offset
  const count = u16(r, start)
  if (count === null || count > 500) return entries
  for (let i = 0; i < count; i++) {
    const at = start + 2 + i * 12
    const tag = u16(r, at)
    const type = u16(r, at + 2)
    const n = u32(r, at + 4)
    if (tag === null || type === null || n === null) break
    const size = (TYPE_SIZE[type] ?? 1) * n
    const pointer = size > 4 ? u32(r, at + 8) : null
    entries.set(tag, { type, count: n, valueAt: pointer === null ? at + 8 : r.base + pointer })
  }
  return entries
}

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 }

function ascii(r: Reader, e: Entry | undefined): string | null {
  if (e?.type !== 2 || e.valueAt + e.count > r.view.byteLength) return null
  let text = ''
  for (let i = 0; i < e.count; i++) {
    const code = r.view.getUint8(e.valueAt + i)
    if (code === 0) break
    text += String.fromCharCode(code)
  }
  return text
}

function rationals(r: Reader, e: Entry | undefined, want: number): number[] | null {
  if (e?.type !== 5 || e.count < want || e.valueAt + want * 8 > r.view.byteLength) return null
  const out: number[] = []
  for (let i = 0; i < want; i++) {
    const num = r.view.getUint32(e.valueAt + i * 8, r.little)
    const den = r.view.getUint32(e.valueAt + i * 8 + 4, r.little)
    if (den === 0) return null
    out.push(num / den)
  }
  return out
}

function degrees(r: Reader, value: Entry | undefined, ref: string | null, negative: string) {
  const dms = rationals(r, value, 3)
  if (!dms || ref === null) return null
  const [d = 0, m = 0, s = 0] = dms
  const deg = d + m / 60 + s / 3600
  return ref.toUpperCase().startsWith(negative) ? -deg : deg
}

/** "2026:11:28 08:14:03" plus an optional "+01:00" offset, as an ISO instant. */
export function exifDateToIso(text: string, offset: string | null): string | null {
  const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(text)
  if (!m) return null
  const [, y, mo, d, h, mi, s] = m
  const local = `${y}-${mo}-${d}T${h}:${mi}:${s}`
  const zone = offset && /^[+-]\d{2}:\d{2}$/.test(offset) ? offset : null
  // Without an offset the camera's clock is taken as the phone's own time zone.
  const date = zone ? new Date(`${local}${zone}`) : new Date(local)
  return Number.isNaN(date.getTime()) || Number(y) < 1990 ? null : date.toISOString()
}

function readTiff(view: DataView, base: number): ExifFacts {
  const order = view.byteLength >= base + 2 ? view.getUint16(base) : 0
  if (order !== 0x4949 && order !== 0x4d4d) return NONE
  const r: Reader = { view, little: order === 0x4949, base }
  if (u16(r, base + 2) !== 42) return NONE
  const first = u32(r, base + 4)
  if (first === null) return NONE
  const ifd0 = readIfd(r, first)

  let takenAt: string | null = null
  const exifAt = ifd0.get(TAG_EXIF_IFD)
  const exifOffset = exifAt ? u32(r, exifAt.valueAt) : null
  if (exifOffset !== null) {
    const exif = readIfd(r, exifOffset)
    const date = ascii(r, exif.get(TAG_DATE_ORIGINAL))
    if (date) takenAt = exifDateToIso(date, ascii(r, exif.get(TAG_OFFSET_ORIGINAL)))
  }

  let location: ExifFacts['location'] = null
  const gpsAt = ifd0.get(TAG_GPS_IFD)
  const gpsOffset = gpsAt ? u32(r, gpsAt.valueAt) : null
  if (gpsOffset !== null) {
    const gps = readIfd(r, gpsOffset)
    const lat = degrees(r, gps.get(GPS_LAT), ascii(r, gps.get(GPS_LAT_REF)), 'S')
    const lng = degrees(r, gps.get(GPS_LNG), ascii(r, gps.get(GPS_LNG_REF)), 'W')
    const accuracy = rationals(r, gps.get(GPS_ACCURACY), 1)?.[0]
    const valid = lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
    // 0, 0 is what some cameras write when they had no fix.
    if (valid && !(lat === 0 && lng === 0)) {
      location = { lat, lng, accuracyM: accuracy === undefined ? null : Math.round(accuracy) }
    }
  }
  return { takenAt, location }
}

/**
 * The time and place a JPEG's camera recorded, from its Exif segment (APP1). Give it the start
 * of the file (64 KB is plenty). Anything that isn't a readable JPEG gives nothing.
 */
export function readExif(bytes: ArrayBuffer): ExifFacts {
  const view = new DataView(bytes)
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return NONE
  let at = 2
  while (at + 4 <= view.byteLength) {
    if (view.getUint8(at) !== 0xff) return NONE
    const marker = view.getUint8(at + 1)
    // The image data starts: there was no Exif before it.
    if (marker === 0xda || marker === 0xd9) return NONE
    const length = view.getUint16(at + 2)
    if (length < 2) return NONE
    const isExif =
      marker === 0xe1 &&
      at + 10 <= view.byteLength &&
      view.getUint32(at + 4) === 0x45786966 && // "Exif"
      view.getUint16(at + 8) === 0
    if (isExif) return readTiff(view, at + 10)
    at += 2 + length
  }
  return NONE
}
