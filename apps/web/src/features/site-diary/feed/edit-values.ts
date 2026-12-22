import {
  addDays,
  type DiaryDetail,
  entryDateWindow,
  TIME_LOST_CHIPS,
  type UpdateDiaryEntryInput,
} from '@vento/shared'
import type { FieldErrors, Resolver } from 'react-hook-form'
import { type EntryFormValues, entryProblems, payloadFrom } from '../form/entry-values'

/*
 * The author's correction within 24 hours (plan §2): the quick entry's fields and rules, filled
 * from the entry. The date window counts from the day it was saved on the phone, not today.
 */

/** The entry as the form holds it. */
export function editValues(entry: DiaryDetail): EntryFormValues {
  const minutes = entry.delay?.minutesLost ?? null
  const chip = TIME_LOST_CHIPS.find((c) => c.minutes === minutes)
  return {
    projectId: entry.project.id,
    areaId: entry.area?.id ?? '',
    entryOn: entry.entryOn,
    workDone: entry.workDone,
    phraseKeys: entry.phraseKeys,
    workers: entry.workers,
    delay: entry.delay?.reason ?? 'none',
    timeLost: minutes === null ? '' : chip ? chip.key : 'hours',
    hours: minutes !== null && !chip ? String(minutes / 60) : '',
    delayNote: entry.delay?.note ?? '',
    issueOpen: false,
    issueType: '',
    issueText: '',
    issuePhoto: '',
  }
}

/** The days the entry may be for: the save day on the phone and the 7 before it, newest first. */
export function editDays(entry: Pick<DiaryDetail, 'savedOnDeviceAt'>): string[] {
  const { from, to } = entryDateWindow(new Date(entry.savedOnDeviceAt))
  const days: string[] = []
  for (let d = to; d >= from; d = addDays(d, -1)) days.push(d)
  return days
}

/** A resolver that checks the date against the phone's save day. */
export function editResolver(entry: DiaryDetail): Resolver<EntryFormValues> {
  const saved = new Date(entry.savedOnDeviceAt)
  return async (values) => {
    const problems = entryProblems(values, saved)
    const errors: FieldErrors<EntryFormValues> = {}
    for (const [field, message] of Object.entries(problems)) {
      errors[field as keyof EntryFormValues] = { type: 'rule', message }
    }
    return Object.keys(errors).length > 0 ? { values: {}, errors } : { values, errors: {} }
  }
}

/** The update request: the editable fields as they stand now, against the version read. */
export function updateFrom(entry: DiaryDetail, values: EntryFormValues): UpdateDiaryEntryInput {
  const p = payloadFrom(values, [], null)
  return {
    id: entry.id,
    expectedVersion: entry.version,
    areaId: p.areaId,
    entryOn: p.entryOn,
    workDone: p.workDone,
    phraseKeys: p.phraseKeys,
    workers: p.workers,
    delay: p.delay,
  }
}
