import { createDiaryEntryInput, type DiarySetup } from '@vento/shared'
import { todayInLagos } from '@vento/ui/lib/format'
import { describe, expect, it } from 'vitest'
import {
  type EntryFormValues,
  entryProblems,
  entryResolver,
  minutesFrom,
  newEntryValues,
  payloadFrom,
  savedLocation,
} from './entry-values'

const project: DiarySetup['projects'][number] = {
  id: '01938000-0000-7000-8000-0000000000b1',
  name: 'Victoria Gardens Phase 2',
  entityName: 'Victoria Gardens Dev. Ltd',
  status: 'in_construction',
  areas: [{ id: '01938000-0000-7000-8000-0000000000c3', name: 'Block C' }],
  lastWorkers: [
    { areaId: '01938000-0000-7000-8000-0000000000c3', workers: 38, on: '2026-11-29' },
    { areaId: null, workers: 7, on: '2026-11-28' },
  ],
}

const values = (over: Partial<EntryFormValues> = {}): EntryFormValues => ({
  ...newEntryValues({ project, areaId: project.areas[0]?.id ?? '', today: todayInLagos() }),
  workDone: 'Concrete pour. ',
  ...over,
})

const check = async (v: EntryFormValues) =>
  (await entryResolver(v, undefined, { fields: {}, shouldUseNativeValidation: false })).errors

describe('new entry values', () => {
  it("starts from the area's last worker count, or 0", () => {
    expect(values().workers).toBe(38)
    expect(newEntryValues({ project, areaId: '', today: '2026-11-30' }).workers).toBe(7)
    expect(newEntryValues({ project: undefined, areaId: '', today: '2026-11-30' }).workers).toBe(0)
  })
})

describe('time lost', () => {
  it('maps the chips to minutes: half day 4 h, full day 8 h', () => {
    expect(minutesFrom({ timeLost: 'half_day', hours: '' })).toBe(240)
    expect(minutesFrom({ timeLost: 'full_day', hours: '' })).toBe(480)
    expect(minutesFrom({ timeLost: 'hours', hours: '3,5' })).toBe(210)
    expect(minutesFrom({ timeLost: 'hours', hours: '3.25' })).toBeNull()
  })
})

describe('the request', () => {
  it('becomes the shared create request, Site-wide as no area', () => {
    const payload = payloadFrom(
      values({ areaId: '', delay: 'materials', timeLost: 'full_day', delayNote: 'left over' }),
      [],
      null,
    )
    expect(payload).toMatchObject({
      areaId: null,
      workDone: 'Concrete pour.',
      delay: { reason: 'materials', minutesLost: 480, note: null },
      issue: null,
    })
  })

  it('keeps the save location rounded as the server does, before it reaches the phone', () => {
    const fix = { lat: 6.469_812_3, lng: 3.585_249_9, accuracyM: 12.6, at: '2026-11-30T07:00:00Z' }
    expect(payloadFrom(values(), [], fix).location).toEqual({
      lat: 6.4698,
      lng: 3.5852,
      accuracyM: 13,
      at: '2026-11-30T07:00:00Z',
    })
    expect(savedLocation(null)).toBeNull()
  })

  it("points the issue at its photo's position", () => {
    const payload = payloadFrom(
      values({
        issueOpen: true,
        issueType: 'safety',
        issueText: 'No toe boards',
        issuePhoto: 'p2',
      }),
      ['p1', 'p2'],
      null,
    )
    expect(payload.issue).toEqual({
      type: 'safety',
      description: 'No toe boards',
      photoPosition: 1,
    })
  })
})

describe('checks', () => {
  it('accepts a filled-in entry', async () => {
    expect(await check(values())).toEqual({})
  })

  it('asks what was done', async () => {
    expect((await check(values({ workDone: ' ' }))).workDone?.message).toBe(
      'Say what was done today',
    )
  })

  it('asks for the time lost once a delay is picked', async () => {
    expect((await check(values({ delay: 'power' }))).timeLost?.message).toBe('Pick the time lost')
  })

  it('asks what caused an Other delay, in the server’s words', async () => {
    const errors = await check(values({ delay: 'other', timeLost: 'two_hours' }))
    expect(errors.delayNote?.message).toBe('Say what caused the delay.')
  })

  it('refuses a date outside today and the week before', async () => {
    expect((await check(values({ entryOn: '2026-01-01' }))).entryOn?.message).toBe(
      'Pick today or a day in the last week.',
    )
  })

  it('asks for a number of workers in the schema’s words', async () => {
    expect((await check(values({ workers: Number.NaN }))).workers?.message).toBe(
      'Enter the number of workers',
    )
    expect((await check(values({ workers: 2.5 }))).workers?.message).toBe(
      'Enter a whole number of workers',
    )
    expect((await check(values({ workers: -1 }))).workers?.message).toBe('Enter 0 or more workers')
  })

  it('refuses hidden characters in the delay note and the issue', async () => {
    const note = await check(
      values({ delay: 'other', timeLost: 'one_hour', delayNote: 'A\u200eB c' }),
    )
    const issue = await check(
      values({ issueOpen: true, issueType: 'safety', issueText: 'Loose\u202erail' }),
    )
    expect(note.delayNote?.message).toBe('Remove hidden characters, like tabs')
    expect(issue.issueText?.message).toBe('Remove hidden characters, like tabs')
  })

  it('asks what kind of issue it is', async () => {
    const errors = await check(values({ issueOpen: true, issueText: 'Loose rail' }))
    expect(errors.issueType?.message).toBe('Pick what kind of issue it is')
  })
})

describe('agreement with the shared schema', () => {
  const cases: [string, Partial<EntryFormValues>][] = [
    ['a filled-in entry', {}],
    ['no work done', { workDone: 'x' }],
    ['too much work done', { workDone: 'a'.repeat(2001) }],
    ['a tab in the text', { workDone: 'Pour\tslab' }],
    ['too many workers', { workers: 2001 }],
    ['negative workers', { workers: -1 }],
    ['a part worker', { workers: 2.5 }],
    ['a negative part worker', { workers: -1.5 }],
    ['workers that are not a number', { workers: Number.NaN }],
    [
      'a delay note over 300 characters',
      { delay: 'other', timeLost: 'one_hour', delayNote: 'a'.repeat(301) },
    ],
    [
      'a hidden character in the delay note',
      { delay: 'other', timeLost: 'one_hour', delayNote: 'Gen\u200eset failed' },
    ],
    [
      'an issue over 500 characters',
      { issueOpen: true, issueType: 'quality', issueText: 'a'.repeat(501) },
    ],
    [
      'a hidden character in the issue',
      { issueOpen: true, issueType: 'safety', issueText: 'Loose\u202erail' },
    ],
    ['24.5 hours lost', { delay: 'power', timeLost: 'hours', hours: '24.5' }],
    ['0 hours lost', { delay: 'power', timeLost: 'hours', hours: '0' }],
    ['an Other delay without a note', { delay: 'other', timeLost: 'one_hour' }],
    ['a delay with typed hours', { delay: 'power', timeLost: 'hours', hours: '24' }],
    ['a date in the future', { entryOn: '2099-01-01' }],
    ['a short issue', { issueOpen: true, issueType: 'quality', issueText: 'no' }],
  ]
  it.each(cases)('agrees on %s', (_, over) => {
    const v = values(over)
    const parsed = createDiaryEntryInput.safeParse({
      ...payloadFrom(v, [], null),
      clientId: crypto.randomUUID(),
      expectedUserId: '01938000-0000-7000-8000-000000000000',
      savedOnDeviceAt: new Date().toISOString(),
      queued: false,
    })
    const messages = parsed.success ? [] : parsed.error.issues.map((i) => i.message)
    const ours = Object.values(entryProblems(v))
    expect(ours.length === 0).toBe(parsed.success)
    for (const message of ours) expect(messages).toContain(message)
  })
})
