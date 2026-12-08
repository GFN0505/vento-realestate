import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { exifSegment, JFIF, jpeg } from '@/lib/upload/jpeg.test-helpers'
import { jpegSegments } from '@/lib/upload/jpeg-clean'
import { fitSize } from '@/lib/upload/resize-photo'
import {
  encodeOffPage,
  PhotoPrepareFailed,
  PhotoProblem,
  placeAndTime,
  preparePhoto,
} from './prepare'

const now = new Date('2026-11-30T07:00:00Z')
const fix = { lat: 6.469_812_3, lng: 3.585_249_9, accuracyM: 12.4, at: now.toISOString() }

describe('fitSize', () => {
  it('scales the long edge down to 1,600 and 400, keeping the shape', () => {
    expect(fitSize(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 })
    expect(fitSize(3000, 4000, 400)).toEqual({ width: 300, height: 400 })
  })

  it('never scales a small photo up', () => {
    expect(fitSize(800, 600, 1600)).toEqual({ width: 800, height: 600 })
  })
})

describe('placeAndTime', () => {
  it("prefers the camera's own time and place, rounded to 4 decimals", () => {
    const facts = placeAndTime(
      {
        takenAt: '2026-11-30T06:00:00.000Z',
        location: { lat: 6.469_871, lng: 3.585_23, accuracyM: null },
      },
      { fix, now },
    )
    expect(facts).toEqual({
      takenAt: '2026-11-30T06:00:00.000Z',
      timeSource: 'photo',
      location: { lat: 6.4699, lng: 3.5852, accuracyM: 0 },
      locationSource: 'photo',
    })
  })

  it("uses the phone's location and time when the photo has none", () => {
    const facts = placeAndTime({ takenAt: null, location: null }, { fix, now })
    expect(facts.timeSource).toBe('device')
    expect(facts.locationSource).toBe('device')
    expect(facts.location).toEqual({ lat: 6.4698, lng: 3.5852, accuracyM: 12 })
  })

  it('saves a photo with no location at all as none, never refused', () => {
    const facts = placeAndTime({ takenAt: null, location: null }, { fix: null, now })
    expect(facts).toMatchObject({ location: null, locationSource: 'none' })
  })
})

describe('preparePhoto', () => {
  it('keeps the camera facts outside the file and writes no metadata into it', async () => {
    const original = new Blob([
      jpeg([
        JFIF,
        exifSegment(true, { date: '2026:11:30 07:30:00', offset: '+01:00' }),
      ]) as Uint8Array<ArrayBuffer>,
    ])
    // A browser encoder that (wrongly) copies the Exif across: the clean step removes it.
    const leaky = jpeg([
      JFIF,
      exifSegment(true, { date: '2026:11:30 07:30:00' }),
    ]) as Uint8Array<ArrayBuffer>
    const encode = async () => ({
      full: new Blob([leaky]),
      thumb: new Blob([leaky]),
      width: 1600,
      height: 1200,
    })
    const photo = await preparePhoto(original, { fix: null, now }, encode)
    expect(photo.takenAt).toBe('2026-11-30T06:30:00.000Z')
    for (const blob of [photo.full, photo.thumb]) {
      const bytes = new Uint8Array(await blob.arrayBuffer())
      expect(jpegSegments(bytes)?.segments.map((s) => s.marker)).not.toContain(0xe1)
    }
  })

  it('refuses a photo the phone cannot decode, with words to act on', async () => {
    const encode = () => Promise.reject(new Error('decode'))
    await expect(preparePhoto(new Blob(['heic']), { fix: null, now }, encode)).rejects.toThrow(
      /couldn't be read/,
    )
  })
})

describe('preparing several photos', () => {
  const clean = jpeg([JFIF]) as Uint8Array<ArrayBuffer>
  const encoded = { full: new Blob([clean]), thumb: new Blob([clean]), width: 1600, height: 1200 }

  it('prepares one photo at a time, in the order they were added', async () => {
    let running = 0
    let most = 0
    const order: string[] = []
    const encode = async (file: Blob) => {
      running++
      most = Math.max(most, running)
      await new Promise((resolve) => setTimeout(resolve, 5))
      order.push(await file.text())
      running--
      return encoded
    }
    await Promise.all(
      ['a', 'b', 'c'].map((name) => preparePhoto(new Blob([name]), { fix: null, now }, encode)),
    )
    expect(most).toBe(1)
    expect(order).toEqual(['a', 'b', 'c'])
  })

  it('carries on with the next photo after one fails', async () => {
    const encode = vi
      .fn()
      .mockRejectedValueOnce(new PhotoPrepareFailed())
      .mockResolvedValueOnce(encoded)
    const first = preparePhoto(new Blob(['a']), { fix: null, now }, encode)
    const second = preparePhoto(new Blob(['b']), { fix: null, now }, encode)
    await expect(first).rejects.toBeInstanceOf(PhotoPrepareFailed)
    await expect(second).resolves.toMatchObject({ width: 1600 })
  })
})

describe('the photo worker', () => {
  class FakeWorker {
    static made: FakeWorker[] = []
    onmessage: ((event: MessageEvent) => void) | null = null
    onerror: (() => void) | null = null
    onmessageerror: (() => void) | null = null
    terminated = false
    posted: number[] = []
    constructor() {
      FakeWorker.made.push(this)
    }
    postMessage(data: { id: number }) {
      this.posted.push(data.id)
    }
    terminate() {
      this.terminated = true
    }
  }

  beforeEach(() => {
    FakeWorker.made = []
    vi.stubGlobal('Worker', FakeWorker)
    vi.stubGlobal('OffscreenCanvas', class {})
  })
  afterEach(() => vi.unstubAllGlobals())

  it('fails every waiting photo with Try again when the worker crashes, then starts a new one', async () => {
    const one = encodeOffPage(new Blob(['a']))
    const two = encodeOffPage(new Blob(['b']))
    const crashed = FakeWorker.made[0]
    crashed?.onerror?.()

    await expect(one).rejects.toBeInstanceOf(PhotoPrepareFailed)
    await expect(two).rejects.toThrow("A photo couldn't be prepared. Try again, or remove it.")
    expect(crashed?.terminated).toBe(true)

    void encodeOffPage(new Blob(['c'])).catch(() => {})
    expect(FakeWorker.made).toHaveLength(2)
    FakeWorker.made[1]?.onmessageerror?.()
  })

  it('refuses a photo the worker could not decode, as unreadable', async () => {
    const one = encodeOffPage(new Blob(['a']))
    const w = FakeWorker.made.at(-1)
    w?.onmessage?.(new MessageEvent('message', { data: { id: w.posted.at(-1), ok: false } }))
    await expect(one).rejects.toBeInstanceOf(PhotoProblem)
    await expect(one).rejects.not.toBeInstanceOf(PhotoPrepareFailed)
  })
})
