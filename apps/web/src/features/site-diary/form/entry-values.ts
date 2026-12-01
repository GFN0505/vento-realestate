import {
  DELAY_NOTE_MESSAGE,
  DIARY_NOTE_MAX,
  DIARY_WORK_DONE_MAX,
  type DiaryDelayReason,
  type DiaryPhraseKey,
  type DiarySetup,
  ENTRY_DATE_MESSAGE,
  HIDDEN_CHARACTERS_IN_TEXT_MESSAGE,
  hasHiddenCharactersInText,
  hoursToMinutes,
  ISSUE_DESCRIPTION_MAX,
  type IssueType,
  isEntryDateAllowed,
  DIARY_MESSAGES as M,
  MAX_DIARY_WORKERS,
  roundCoordinate,
  TIME_LOST_CHIPS,
} from '@vento/shared'
import type { FieldErrors, Resolver } from 'react-hook-form'
import type { EntryPayload } from '../outbox/types'
import type { Fix } from '../photos/prepare'

/*
 * What New diary entry holds while typing, and the request it becomes, checked with the shared
 * rules and words (the server checks the same with the shared create schema).
 */

export type DelayChoice = 'none' | DiaryDelayReason
export type TimeLostChoice = '' | (typeof TIME_LOST_CHIPS)[number]['key'] | 'hours'

export type EntryFormValues = {
  projectId: string
  /** '' = Site-wide. */
  areaId: string
  entryOn: string
  workDone: string
  phraseKeys: DiaryPhraseKey[]
  workers: number
  delay: DelayChoice
  timeLost: TimeLostChoice
  /** Typed hours, when `timeLost` is `hours`. */
  hours: string
  delayNote: string
  issueOpen: boolean
  issueType: IssueType | ''
  issueText: string
  /** The photo the issue shows, by its key in the photo list; '' = none. */
  issuePhoto: string
}

type Project = DiarySetup['projects'][number]

/** The worker count to start from for an area: its latest, else 0. */
export function lastWorkers(project: Project | undefined, areaId: string) {
  return project?.lastWorkers.find((w) => (w.areaId ?? '') === areaId) ?? null
}

export function newEntryValues(input: {
  project: Project | undefined
  areaId: string
  today: string
}): EntryFormValues {
  return {
    projectId: input.project?.id ?? '',
    areaId: input.areaId,
    entryOn: input.today,
    workDone: '',
    phraseKeys: [],
    workers: lastWorkers(input.project, input.areaId)?.workers ?? 0,
    delay: 'none',
    timeLost: '',
    hours: '',
    delayNote: '',
    issueOpen: false,
    issueType: '',
    issueText: '',
    issuePhoto: '',
  }
}

/** Time lost in minutes, or null when it isn't picked (or typed hours aren't a half-hour step). */
export function minutesFrom(values: Pick<EntryFormValues, 'timeLost' | 'hours'>): number | null {
  if (values.timeLost === '') return null
  if (values.timeLost === 'hours') {
    const typed = values.hours.trim().replace(',', '.')
    return typed === '' ? null : hoursToMinutes(Number(typed))
  }
  return TIME_LOST_CHIPS.find((c) => c.key === values.timeLost)?.minutes ?? null
}

const orNull = (text: string) => (text.trim() === '' ? null : text.trim())

/**
 * Where the phone was, as the server keeps it: 4 decimals (about 11 m) and whole metres. Rounded
 * before it's stored on the phone, so the outbox never holds a finer position than Vento does.
 */
export function savedLocation(fix: Fix | null): EntryPayload['location'] {
  if (!fix) return null
  return {
    lat: Number(roundCoordinate(fix.lat)),
    lng: Number(roundCoordinate(fix.lng)),
    accuracyM: Math.round(fix.accuracyM),
    at: fix.at,
  }
}

/** The request the outbox keeps. `photoKeys` are the photos in order (position = index). */
export function payloadFrom(
  values: EntryFormValues,
  photoKeys: readonly string[],
  location: Fix | null,
): EntryPayload {
  const minutes = minutesFrom(values)
  const photoIndex = photoKeys.indexOf(values.issuePhoto)
  return {
    projectId: values.projectId,
    areaId: values.areaId === '' ? null : values.areaId,
    entryOn: values.entryOn,
    workDone: values.workDone.trim(),
    phraseKeys: values.phraseKeys,
    workers: values.workers,
    delay:
      values.delay === 'none'
        ? null
        : {
            reason: values.delay,
            minutesLost: minutes ?? 0,
            note: values.delay === 'other' ? orNull(values.delayNote) : null,
          },
    location: savedLocation(location),
    issue:
      values.issueOpen && values.issueType
        ? {
            type: values.issueType,
            description: values.issueText.trim(),
            photoPosition: photoIndex >= 0 ? photoIndex : null,
          }
        : null,
  }
}

const textProblem = (text: string, min: number, max: number, short: string, long: string) => {
  const t = text.trim()
  if (t.length < min) return short
  if (t.length > max) return long
  return hasHiddenCharactersInText(t) ? HIDDEN_CHARACTERS_IN_TEXT_MESSAGE : null
}

/**
 * The create schema's rules and words, checked on the phone from the zod-free catalog: the
 * form's chunk is precached and opened on weak networks, so it doesn't carry zod (plan §8).
 * entry-values.test.ts proves it agrees with the shared schema.
 */
export function entryProblems(
  values: EntryFormValues,
  now = new Date(),
): Partial<Record<keyof EntryFormValues, string>> {
  const out: Partial<Record<keyof EntryFormValues, string>> = {}
  const add = (field: keyof EntryFormValues, message: string | null) => {
    if (message) out[field] ??= message
  }
  if (values.projectId === '') add('projectId', 'Pick a project')
  add('workDone', textProblem(values.workDone, 2, DIARY_WORK_DONE_MAX, M.workDone, M.workDoneLong))
  const w = values.workers
  // The schema's order and words: a number, then whole, then the range.
  if (!Number.isFinite(w)) add('workers', M.workersNumber)
  else if (!Number.isInteger(w)) add('workers', M.workersWhole)
  else if (w < 0) add('workers', M.workersMin)
  else if (w > MAX_DIARY_WORKERS) add('workers', M.workersMax)
  if (values.delay !== 'none') {
    if (minutesFrom(values) === null) {
      add(
        values.timeLost === 'hours' ? 'hours' : 'timeLost',
        values.timeLost === 'hours' ? M.timeLost : 'Pick the time lost',
      )
    }
    if (values.delay === 'other') {
      add(
        'delayNote',
        textProblem(values.delayNote, 3, DIARY_NOTE_MAX, DELAY_NOTE_MESSAGE, M.noteLong),
      )
    }
  }
  if (!isEntryDateAllowed(values.entryOn, now)) add('entryOn', ENTRY_DATE_MESSAGE)
  if (values.issueOpen) {
    if (!values.issueType) add('issueType', 'Pick what kind of issue it is')
    add('issueText', textProblem(values.issueText, 3, ISSUE_DESCRIPTION_MAX, M.issue, M.issueLong))
  }
  return out
}

export const entryResolver: Resolver<EntryFormValues> = async (values) => {
  const problems = entryProblems(values)
  const errors: FieldErrors<EntryFormValues> = {}
  for (const [field, message] of Object.entries(problems)) {
    errors[field as keyof EntryFormValues] = { type: 'rule', message }
  }
  return Object.keys(errors).length > 0 ? { values: {}, errors } : { values, errors: {} }
}
