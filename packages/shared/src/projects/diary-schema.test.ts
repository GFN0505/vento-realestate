import { describe, expect, it } from 'vitest'
import { createDiaryEntryInput, diaryDelayInput, hideDiaryPhotoInput } from './diary-schema'
import { addDays, lagosTodayIso } from './progress'

const idN = (n: number) => `01900000-0000-7000-8000-${String(n).padStart(12, '0')}`
const now = new Date()

const valid = {
  clientId: '5b1f1a2e-3c4d-4e5f-8a9b-0c1d2e3f4a5b',
  expectedUserId: idN(1),
  projectId: idN(2),
  areaId: null,
  entryOn: lagosTodayIso(now),
  workDone: 'Concrete pour',
  workers: 42,
  delay: null,
  location: null,
  savedOnDeviceAt: now.toISOString(),
  queued: false,
}

const photo = (position: number) => ({
  position,
  fileId: idN(100 + position * 2),
  thumbFileId: idN(101 + position * 2),
  takenAt: null,
  timeSource: null,
  location: null,
  locationSource: 'none',
})

const messages = (r: { error?: { issues: { message: string }[] } }) =>
  r.error?.issues.map((i) => i.message) ?? []

describe('createDiaryEntryInput', () => {
  it('refuses a queued entry that waited on the phone for over 30 days, not an unqueued one', () => {
    const saved = new Date(now.getTime() - 31 * 86_400_000)
    const old = { ...valid, entryOn: lagosTodayIso(saved), savedOnDeviceAt: saved.toISOString() }
    expect(messages(createDiaryEntryInput.safeParse({ ...old, queued: true }))).toEqual([
      "This entry waited on the phone for over 30 days. Add it again with today's date.",
    ])
    // Not queued: the server takes its own time instead (and the entry date follows it).
    expect(createDiaryEntryInput.safeParse({ ...old, queued: false }).success).toBe(true)
    const recent = new Date(now.getTime() - 29 * 86_400_000)
    expect(
      createDiaryEntryInput.safeParse({
        ...valid,
        entryOn: lagosTodayIso(recent),
        savedOnDeviceAt: recent.toISOString(),
        queued: true,
      }).success,
    ).toBe(true)
  })

  it('takes an entry with no photos, phrases or issue', () => {
    expect(createDiaryEntryInput.parse(valid)).toMatchObject({
      photos: [],
      phraseKeys: [],
      issue: null,
    })
  })

  it('takes today and 7 days back from the phone’s save day, nothing else', () => {
    const today = lagosTodayIso(now)
    expect(createDiaryEntryInput.safeParse({ ...valid, entryOn: addDays(today, -7) }).success).toBe(
      true,
    )
    for (const entryOn of [addDays(today, -8), addDays(today, 1)]) {
      expect(messages(createDiaryEntryInput.safeParse({ ...valid, entryOn }))).toEqual([
        'Pick today or a day in the last week.',
      ])
    }
  })

  it('needs a note for Other', () => {
    const delay = { reason: 'other', minutesLost: 480 }
    expect(messages(createDiaryEntryInput.safeParse({ ...valid, delay }))).toEqual([
      'Say what caused the delay.',
    ])
    expect(
      diaryDelayInput.safeParse({ ...delay, note: 'Community blocked the gate' }).success,
    ).toBe(true)
  })

  it('takes time lost only in half hours up to 24 hours', () => {
    for (const minutesLost of [45, 0, 1470]) {
      expect(diaryDelayInput.safeParse({ reason: 'materials', minutesLost }).success).toBe(false)
    }
    expect(diaryDelayInput.safeParse({ reason: 'materials', minutesLost: 1440 }).success).toBe(true)
  })

  it('refuses an 11th photo with the spec’s words', () => {
    const photos = Array.from({ length: 11 }, (_, i) => photo(i % 10))
    expect(messages(createDiaryEntryInput.safeParse({ ...valid, photos }))).toContain(
      'Add up to 10 photos to one entry.',
    )
  })

  it('pairs a location with its source and points an issue at one of the photos', () => {
    const located = { ...photo(0), location: { lat: 6.4698, lng: 3.5852, accuracyM: 12 } }
    expect(createDiaryEntryInput.safeParse({ ...valid, photos: [located] }).success).toBe(false)
    const issue = { type: 'safety', description: 'No toe boards', photoPosition: 3 }
    expect(
      messages(createDiaryEntryInput.safeParse({ ...valid, photos: [photo(0)], issue })),
    ).toEqual(['Pick one of this entry’s photos'])
  })
})

describe('hideDiaryPhotoInput', () => {
  it('needs a reason of 3 to 300 characters', () => {
    expect(hideDiaryPhotoInput.safeParse({ photoId: idN(1), reason: 'no' }).success).toBe(false)
    expect(hideDiaryPhotoInput.safeParse({ photoId: idN(1), reason: 'Face visible' }).success).toBe(
      true,
    )
  })
})
