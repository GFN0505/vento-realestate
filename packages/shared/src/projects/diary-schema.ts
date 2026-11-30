import { z } from 'zod'
import { id, isoDate, paginated, paginationInput } from '../common/schemas'
import { HIDDEN_CHARACTERS_IN_TEXT_MESSAGE, hasHiddenCharactersInText } from '../common/text'
import {
  DELAY_NOTE_MESSAGE,
  DIARY_BACK_DAYS,
  DIARY_DELAY_REASONS,
  DIARY_PHRASE_KEYS,
  ENTRY_DATE_MESSAGE,
  ISSUE_STATUSES,
  ISSUE_TYPES,
  isEntryDateAllowed,
  isValidMinutesLost,
  MAX_DIARY_PHOTOS,
  MAX_DIARY_WORKERS,
  PHOTO_LOCATION_SOURCES,
  PHOTO_TIME_SOURCES,
  TOO_MANY_PHOTOS_MESSAGE,
  WAITED_TOO_LONG_MESSAGE,
  waitedTooLong,
} from './diary-catalog'
import { projectStatus } from './schema'

// Site diary and issues (plan §5, PR 2). One schema drives the quick-entry form, the outbox's
// payload and the server; messages are end-user copy. Inputs are strict.

export const diaryDelayReason = z.enum(DIARY_DELAY_REASONS)
export const diaryPhraseKey = z.enum(DIARY_PHRASE_KEYS)
export const issueType = z.enum(ISSUE_TYPES)
export const issueStatus = z.enum(ISSUE_STATUSES)
export const photoTimeSource = z.enum(PHOTO_TIME_SOURCES)
export const photoLocationSource = z.enum(PHOTO_LOCATION_SOURCES)

const noHiddenInText = (v: string) => !hasHiddenCharactersInText(v)

const distinct = <T>(list: readonly T[], key: (v: T) => unknown = (v) => v) =>
  new Set(list.map(key)).size === list.length

export const diaryWorkDone = z
  .string()
  .trim()
  .min(2, { message: 'Say what was done today' })
  .max(2000, { message: 'Use 2,000 characters or fewer' })
  .refine(noHiddenInText, { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE })

export const diaryWorkers = z
  .number({ message: 'Enter the number of workers' })
  .int({ message: 'Enter a whole number of workers' })
  .min(0, { message: 'Enter 0 or more workers' })
  .max(MAX_DIARY_WORKERS, { message: 'Enter 2,000 workers or fewer' })

export const diaryPhraseKeys = z
  .array(diaryPhraseKey)
  .max(DIARY_PHRASE_KEYS.length)
  .refine((v) => distinct(v), { message: 'Pick each phrase once' })

export const minutesLost = z
  .number()
  .int()
  .refine(isValidMinutesLost, { message: 'Pick the time lost, up to 24 hours in half hours' })

const delayNote = z
  .string()
  .trim()
  .min(3, { message: DELAY_NOTE_MESSAGE })
  .max(300, { message: 'Use 300 characters or fewer' })
  .refine(noHiddenInText, { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE })

export const diaryDelayInput = z
  .strictObject({ reason: diaryDelayReason, minutesLost, note: delayNote.nullish() })
  .refine((v) => v.reason !== 'other' || Boolean(v.note), {
    path: ['note'],
    message: DELAY_NOTE_MESSAGE,
  })
export type DiaryDelayInput = z.input<typeof diaryDelayInput>

const latitude = z.number().min(-90).max(90)
const longitude = z.number().min(-180).max(180)
const accuracyM = z.number().int().min(0).max(100_000)

/** Where the phone was at save; null when location wasn't available or was refused. */
export const diaryLocationInput = z.strictObject({
  lat: latitude,
  lng: longitude,
  accuracyM,
  at: z.iso.datetime(),
})

/**
 * One photo: the full file and its phone-made thumbnail (decision 0032), uploaded first, with
 * the time and place kept outside the file. No location is saved as `none`, never refused.
 */
export const diaryPhotoInput = z
  .strictObject({
    position: z
      .number()
      .int()
      .min(0)
      .max(MAX_DIARY_PHOTOS - 1),
    fileId: id,
    thumbFileId: id,
    takenAt: z.iso.datetime().nullable(),
    timeSource: photoTimeSource.nullable(),
    location: z.strictObject({ lat: latitude, lng: longitude, accuracyM }).nullable(),
    locationSource: photoLocationSource,
  })
  .refine((p) => (p.takenAt === null) === (p.timeSource === null), {
    path: ['timeSource'],
    message: 'Say where the photo’s time came from',
  })
  .refine((p) => (p.location === null) === (p.locationSource === 'none'), {
    path: ['locationSource'],
    message: 'Say where the photo’s location came from',
  })
  .refine((p) => p.fileId !== p.thumbFileId, {
    path: ['thumbFileId'],
    message: 'Add the photo’s thumbnail',
  })
export type DiaryPhotoInput = z.input<typeof diaryPhotoInput>

const photoList = z
  .array(diaryPhotoInput)
  .max(MAX_DIARY_PHOTOS, { message: TOO_MANY_PHOTOS_MESSAGE })
  .refine((v) => distinct(v, (p) => p.position), { message: 'Add each photo once' })
  .refine((v) => distinct(v.flatMap((p) => [p.fileId, p.thumbFileId])), {
    message: 'Add each photo once',
  })

export const diaryIssueInput = z.strictObject({
  type: issueType,
  description: z
    .string()
    .trim()
    .min(3, { message: 'Say what’s wrong, e.g. scaffold missing toe boards' })
    .max(500, { message: 'Use 500 characters or fewer' })
    .refine(noHiddenInText, { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE }),
  /** One of the entry's photos, by its position. */
  photoPosition: z
    .number()
    .int()
    .min(0)
    .max(MAX_DIARY_PHOTOS - 1)
    .nullish(),
})
export type DiaryIssueInput = z.input<typeof diaryIssueInput>

/**
 * A new entry. `clientId` is made on the phone (any UUID), so a retried sync returns the stored
 * entry instead of a second one; `expectedUserId` is who saved it on the phone.
 */
export const createDiaryEntryInput = z
  .strictObject({
    clientId: z.uuid(),
    expectedUserId: id,
    projectId: id,
    /** null: Site-wide. */
    areaId: id.nullable(),
    entryOn: isoDate,
    workDone: diaryWorkDone,
    phraseKeys: diaryPhraseKeys.default([]),
    workers: diaryWorkers,
    delay: diaryDelayInput.nullable(),
    location: diaryLocationInput.nullable(),
    /**
     * The phone's clock at save. The server clamps one that runs ahead, and one far behind on
     * a save that didn't wait in the outbox; a queued entry may be at most 30 days old.
     */
    savedOnDeviceAt: z.iso.datetime(),
    /** It waited in the outbox because the phone was offline. */
    queued: z.boolean(),
    photos: photoList.default([]),
    issue: diaryIssueInput.nullable().default(null),
  })
  .refine((v) => isEntryDateAllowed(v.entryOn, new Date(v.savedOnDeviceAt)), {
    path: ['entryOn'],
    message: ENTRY_DATE_MESSAGE,
  })
  // Checked against this clock when parsed (the phone's before it sends, the server's on
  // arrival); the service checks again against the arrival it records.
  .refine((v) => !v.queued || !waitedTooLong(new Date(v.savedOnDeviceAt), new Date()), {
    path: ['savedOnDeviceAt'],
    message: WAITED_TOO_LONG_MESSAGE,
  })
  .refine(
    (v) =>
      v.issue?.photoPosition === undefined ||
      v.issue.photoPosition === null ||
      v.photos.some((p) => p.position === v.issue?.photoPosition),
    { path: ['issue', 'photoPosition'], message: 'Pick one of this entry’s photos' },
  )
export type CreateDiaryEntryInput = z.input<typeof createDiaryEntryInput>

/** The author's correction within 24 hours: only the fields sent change. */
export const updateDiaryEntryInput = z.strictObject({
  id,
  expectedVersion: z.number().int().min(1),
  areaId: id.nullable().optional(),
  entryOn: isoDate.optional(),
  workDone: diaryWorkDone.optional(),
  phraseKeys: diaryPhraseKeys.optional(),
  workers: diaryWorkers.optional(),
  delay: diaryDelayInput.nullable().optional(),
  /** New photos at free positions; the entry keeps at most 10. */
  addPhotos: photoList.optional(),
})
export type UpdateDiaryEntryInput = z.input<typeof updateDiaryEntryInput>

export const DIARY_FILTERS = ['all', 'delays', 'issues', 'mine'] as const
export const MAX_DIARY_PAGE_SIZE = 30

export const listDiaryInput = paginationInput.extend({
  pageSize: z.coerce.number().int().min(1).max(MAX_DIARY_PAGE_SIZE).default(20),
  /** The project filter, intersected with scope. */
  projectId: id.optional(),
  /** The company switcher (decision 0014), intersected with scope. */
  entityId: id.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  filter: z.enum(DIARY_FILTERS).default('all'),
})
export type ListDiaryInput = z.input<typeof listDiaryInput>

export const diaryPhotoLinkInput = z.strictObject({
  photoId: id,
  disposition: z.enum(['inline', 'attachment']),
})
export const diaryPhotoLinkOutput = z.object({ url: z.url(), expiresAt: z.iso.datetime() })

export const hideDiaryPhotoInput = z.strictObject({
  photoId: id,
  reason: z
    .string()
    .trim()
    .min(3, { message: 'Say why you’re hiding it, e.g. a worker’s face is visible' })
    .max(300, { message: 'Use 300 characters or fewer' })
    .refine(noHiddenInText, { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE }),
})
export const restoreDiaryPhotoInput = z.strictObject({ photoId: id })

export const ISSUE_LIST_STATUSES = ['open', 'resolved', 'all'] as const

export const listIssuesInput = paginationInput.extend({
  projectId: id.optional(),
  entityId: id.optional(),
  status: z.enum(ISSUE_LIST_STATUSES).default('open'),
  type: issueType.optional(),
})
export type ListIssuesInput = z.input<typeof listIssuesInput>

// ---------------------------------------------------------------------------------------------
// Outputs

const ref = z.object({ id, name: z.string() })
const person = z.object({ name: z.string() })

export const diaryDelay = z.object({
  reason: diaryDelayReason,
  minutesLost: z.number().int(),
  note: z.string().nullable(),
})

/** A 5-minute signed link to a visible photo's thumbnail (decision 0025). */
export const diaryThumb = z.object({ photoId: id, url: z.url() })

export const diaryIssueRef = z.object({ id, type: issueType, status: issueStatus })

export const diaryRow = z.object({
  id,
  project: ref,
  /** null: Site-wide. */
  area: ref.nullable(),
  entryOn: isoDate,
  savedOnDeviceAt: z.iso.datetime(),
  receivedAt: z.iso.datetime(),
  /** "Saved offline · synced 18:02". */
  queued: z.boolean(),
  author: person,
  /** The first 280 characters; the detail has it all. */
  workDone: z.string(),
  workers: z.number().int(),
  delay: diaryDelay.nullable(),
  /** Visible photos. */
  photoCount: z.number().int().min(0),
  /** The first three visible photos' thumbnails. */
  thumbs: z.array(diaryThumb),
  /** When the links in this row stop working; null without any. */
  linksExpireAt: z.iso.datetime().nullable(),
  issue: diaryIssueRef.nullable(),
  archivedAt: z.iso.datetime().nullable(),
})
export type DiaryRow = z.infer<typeof diaryRow>

export const diaryPhoto = z.object({
  id,
  position: z.number().int(),
  takenAt: z.iso.datetime().nullable(),
  timeSource: photoTimeSource.nullable(),
  location: z.object({ lat: z.number(), lng: z.number(), accuracyM: z.number().int() }).nullable(),
  locationSource: photoLocationSource,
  /** "Photo hidden · {reason}"; a hidden photo is never linked. */
  hidden: z.object({ reason: z.string(), byName: z.string(), at: z.iso.datetime() }).nullable(),
  thumbUrl: z.url().nullable(),
})
export type DiaryPhoto = z.infer<typeof diaryPhoto>

export const issueDetail = z.object({
  id,
  type: issueType,
  description: z.string(),
  status: issueStatus,
  /** One of the entry's photos; null when none, or when it's hidden. */
  photoId: id.nullable(),
  raisedBy: person,
  raisedAt: z.iso.datetime(),
  resolvedBy: person.nullable(),
  resolvedAt: z.iso.datetime().nullable(),
})
export type IssueDetail = z.infer<typeof issueDetail>

export const diaryDetail = diaryRow.extend({
  phraseKeys: z.array(diaryPhraseKey),
  location: z
    .object({ lat: z.number(), lng: z.number(), accuracyM: z.number().int(), at: z.iso.datetime() })
    .nullable(),
  version: z.number().int().min(1),
  /** The author's 24 hours from when it reached Vento. */
  editableUntil: z.iso.datetime(),
  /** The phone's clock ran ahead and the save time was set to when it arrived. */
  deviceClockAdjusted: z.boolean(),
  /** Every photo in position order, hidden ones included (without links). */
  photos: z.array(diaryPhoto),
  issue: issueDetail.nullable(),
  can: z.object({
    edit: z.boolean(),
    archive: z.boolean(),
    restore: z.boolean(),
    hidePhotos: z.boolean(),
  }),
})
export type DiaryDetail = z.infer<typeof diaryDetail>

export const createDiaryEntryOutput = z.object({
  entry: diaryDetail,
  /** The phone sent it before: this is the entry already stored, nothing new was saved. */
  replayed: z.boolean(),
})
export type CreateDiaryEntryOutput = z.infer<typeof createDiaryEntryOutput>

export const listDiaryOutput = paginated(diaryRow)
export type ListDiaryOutput = z.infer<typeof listDiaryOutput>

export const issueRow = z.object({
  id,
  project: ref,
  area: ref.nullable(),
  type: issueType,
  description: z.string(),
  status: issueStatus,
  raisedBy: person,
  raisedAt: z.iso.datetime(),
  /** Whole days open, to now or to when it was resolved: "Open 3 days". */
  openDays: z.number().int().min(0),
  resolvedBy: person.nullable(),
  resolvedAt: z.iso.datetime().nullable(),
  entryId: id,
  thumb: diaryThumb.nullable(),
  linksExpireAt: z.iso.datetime().nullable(),
})
export type IssueRow = z.infer<typeof issueRow>

export const listIssuesOutput = paginated(issueRow).extend({
  /** Open issues in scope (and the project and company filters), whatever the status filter. */
  counts: z.object({
    open: z.number().int().min(0),
    safety: z.number().int().min(0),
    quality: z.number().int().min(0),
    other: z.number().int().min(0),
  }),
})
export type ListIssuesOutput = z.infer<typeof listIssuesOutput>

export const diarySetup = z.object({
  /** Today in Lagos, from the server's clock. */
  today: isoDate,
  /** Open, non-archived projects in scope (in construction first), at most 50. */
  projects: z.array(
    z.object({
      id,
      name: z.string(),
      entityName: z.string(),
      status: projectStatus,
      areas: z.array(ref),
      /** Each area's latest count (null area: Site-wide): "Yesterday: 38" / "Last: 38 · 28 Nov". */
      lastWorkers: z.array(
        z.object({ areaId: id.nullable(), workers: z.number().int(), on: isoDate }),
      ),
    }),
  ),
  /** Ordered by this organization's use over the last 90 days. */
  phrases: z.array(diaryPhraseKey),
  maxPhotos: z.literal(MAX_DIARY_PHOTOS),
  backDays: z.literal(DIARY_BACK_DAYS),
})
export type DiarySetup = z.infer<typeof diarySetup>
