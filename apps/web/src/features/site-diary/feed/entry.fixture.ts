import type { DiaryDetail } from '@vento/shared'

const id = (n: number) => `0193a000-0000-7000-8000-${String(n).padStart(12, '0')}`

/** Halima's entry on Block C, saved offline and synced, with two photos and a safety issue. */
export function entryFixture(overrides: Partial<DiaryDetail> = {}): DiaryDetail {
  return {
    id: id(1),
    project: { id: id(2), name: 'Victoria Gardens Phase 2' },
    area: { id: id(3), name: 'Block C' },
    entryOn: '2026-11-30',
    savedOnDeviceAt: '2026-11-30T06:42:00Z',
    receivedAt: '2026-11-30T17:02:00Z',
    queued: true,
    author: { name: 'Halima Yusuf' },
    workDone: 'Concrete pour. Formwork for the roof slab 80% complete.',
    workers: 42,
    delay: { reason: 'materials', minutesLost: 480, note: null },
    photoCount: 1,
    thumbs: [{ photoId: id(10), url: 'https://files.example/thumb-10.jpg' }],
    linksExpireAt: '2026-11-30T18:07:00Z',
    issue: {
      id: id(20),
      type: 'safety',
      description: 'Scaffold on Block B missing toe boards',
      status: 'open',
      photoId: id(10),
      raisedBy: { name: 'Halima Yusuf' },
      raisedAt: '2026-11-30T17:02:00Z',
      resolvedBy: null,
      resolvedAt: null,
    },
    archivedAt: null,
    phraseKeys: ['concrete_pour', 'formwork'],
    location: { lat: 6.4698, lng: 3.5852, accuracyM: 12, at: '2026-11-30T06:41:00Z' },
    version: 1,
    editableUntil: '2026-12-01T17:02:00Z',
    deviceClockAdjusted: false,
    photos: [
      {
        id: id(10),
        position: 0,
        takenAt: '2026-11-30T06:30:00Z',
        timeSource: 'photo',
        location: null,
        locationSource: 'none',
        hidden: null,
        thumbUrl: 'https://files.example/thumb-10.jpg',
      },
      {
        id: id(11),
        position: 1,
        takenAt: null,
        timeSource: null,
        location: null,
        locationSource: 'none',
        hidden: {
          reason: 'A worker’s face is visible',
          byName: 'Kunle Ojo',
          at: '2026-11-30T18:00:00Z',
        },
        thumbUrl: null,
      },
    ],
    can: { edit: true, archive: true, restore: false, hidePhotos: true },
    ...overrides,
  }
}
