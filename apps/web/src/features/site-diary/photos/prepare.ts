import { type PhotoLocationSource, type PhotoTimeSource, roundCoordinate } from '@vento/shared'
import { cleanJpeg } from '@/lib/upload/jpeg-clean'
import { type Encoded, encodePhoto } from '@/lib/upload/resize-photo'
import { readExif } from './exif'

// One picked or taken photo, made ready for the outbox (decision 0032): the camera's own time and
// place read first, then the photo re-encoded twice and checked clean. The original never leaves
// the phone.

/** The phone's own position, from use-location. */
export type Fix = { lat: number; lng: number; accuracyM: number; at: string }

export type PreparedPhoto = {
  full: Blob
  thumb: Blob
  width: number
  height: number
  takenAt: string
  timeSource: PhotoTimeSource
  location: { lat: number; lng: number; accuracyM: number } | null
  locationSource: PhotoLocationSource
}

export const PHOTO_UNREADABLE =
  "This photo couldn't be read. Take it again with the camera, or pick a JPG."

export const PHOTO_NOT_PREPARED = "A photo couldn't be prepared. Try again, or remove it."

/** The photo can't be used: its message says why (shown, and the photo isn't added). */
export class PhotoProblem extends Error {}

/** Preparing stopped (the photo worker crashed or ran out of memory): Try again can work. */
export class PhotoPrepareFailed extends Error {
  constructor() {
    super(PHOTO_NOT_PREPARED)
  }
}

type Encode = (file: Blob) => Promise<Encoded>

const EXIF_HEAD_BYTES = 128 * 1024

const round = (value: number) => Number(roundCoordinate(value))

/** Where and when: the camera's record first, the phone's otherwise (labelled by source). */
export function placeAndTime(
  exif: ReturnType<typeof readExif>,
  device: { fix: Fix | null; now: Date },
): Pick<PreparedPhoto, 'takenAt' | 'timeSource' | 'location' | 'locationSource'> {
  const time = exif.takenAt
    ? { takenAt: exif.takenAt, timeSource: 'photo' as const }
    : { takenAt: device.now.toISOString(), timeSource: 'device' as const }
  if (exif.location) {
    const { lat, lng, accuracyM } = exif.location
    // The camera didn't say how sure it was: 0 stands for "not recorded".
    const location = { lat: round(lat), lng: round(lng), accuracyM: accuracyM ?? 0 }
    return { ...time, location, locationSource: 'photo' }
  }
  if (device.fix) {
    const { lat, lng, accuracyM } = device.fix
    const location = { lat: round(lat), lng: round(lng), accuracyM: Math.round(accuracyM) }
    return { ...time, location, locationSource: 'device' }
  }
  return { ...time, location: null, locationSource: 'none' }
}

async function clean(blob: Blob): Promise<Blob> {
  const bytes = cleanJpeg(new Uint8Array(await blob.arrayBuffer()))
  if (!bytes) throw new PhotoProblem(PHOTO_UNREADABLE)
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' })
}

async function prepareNow(
  file: Blob,
  device: { fix: Fix | null; now: Date },
  encode: Encode,
): Promise<PreparedPhoto> {
  const exif = readExif(await file.slice(0, EXIF_HEAD_BYTES).arrayBuffer())
  let encoded: Encoded
  try {
    encoded = await encode(file)
  } catch (error) {
    if (error instanceof PhotoPrepareFailed) throw error
    throw new PhotoProblem(PHOTO_UNREADABLE)
  }
  const [full, thumb] = await Promise.all([clean(encoded.full), clean(encoded.thumb)])
  return {
    full,
    thumb,
    width: encoded.width,
    height: encoded.height,
    ...placeAndTime(exif, device),
  }
}

let queue: Promise<unknown> = Promise.resolve()

/**
 * Prepares photos one at a time, in the order they were added: ten photos decoded at once can
 * exhaust a mid-range phone's memory.
 */
export function preparePhoto(
  file: Blob,
  device: { fix: Fix | null; now: Date },
  encode: Encode = encodeOffPage,
): Promise<PreparedPhoto> {
  const run = queue.then(() => prepareNow(file, device, encode))
  queue = run.catch(() => undefined)
  return run
}

type Answer = { ok: boolean; encoded?: Encoded; crashed?: boolean }

let worker: Worker | null = null
let nextId = 0
const waiting = new Map<number, (answer: Answer) => void>()

/** The worker died or a message couldn't be read: every waiting photo fails, a new one starts. */
function dropWorker() {
  worker?.terminate()
  worker = null
  for (const answer of waiting.values()) answer({ ok: false, crashed: true })
  waiting.clear()
}

function photoWorker(): Worker | null {
  if (worker) return worker
  if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function') return null
  try {
    const w = new Worker(new URL('./photo-worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (event: MessageEvent<{ id: number } & Answer>) => {
      waiting.get(event.data.id)?.(event.data)
      waiting.delete(event.data.id)
    }
    w.onerror = dropWorker
    w.onmessageerror = dropWorker
    worker = w
    return w
  } catch {
    return null
  }
}

/** In the worker where the browser allows it; on the page otherwise (older Safari). */
export function encodeOffPage(file: Blob): Promise<Encoded> {
  const w = photoWorker()
  if (!w) return encodePhoto(file)
  const id = nextId++
  return new Promise((resolve, reject) => {
    waiting.set(id, (answer) => {
      if (answer.ok && answer.encoded) resolve(answer.encoded)
      else reject(answer.crashed ? new PhotoPrepareFailed() : new PhotoProblem())
    })
    w.postMessage({ id, file })
  })
}
