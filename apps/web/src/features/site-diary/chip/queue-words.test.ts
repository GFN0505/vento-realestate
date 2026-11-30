import { describe, expect, it } from 'vitest'
import { chipWords, entryExcerpt, entryMeta, entryState, entryTitle, sizeText } from './queue-words'

const now = new Date('2026-11-30T12:00:00Z')
const entry = {
  label: { projectName: 'Victoria Gardens Phase 2', areaName: 'Block C' },
  photoCount: 2,
  bytes: 3_100_000,
  savedAt: '2026-11-30T07:14:00Z',
  status: 'waiting' as const,
  attempts: 0,
  nextAttemptAt: null,
  refusal: null,
}

describe('queue words', () => {
  it('says what, where, how big and when', () => {
    expect(entryTitle(entry)).toBe('Diary · Block C')
    expect(entryTitle({ label: { ...entry.label, areaName: null } })).toBe('Diary · Site-wide')
    expect(entryMeta(entry, now)).toBe('Victoria Gardens Phase 2 · 2 photos · saved 08:14')
    expect(entryMeta({ ...entry, bytes: 6_200_000 }, now)).toBe(
      'Victoria Gardens Phase 2 · 2 photos · 6.2 MB · saved 08:14',
    )
    expect(sizeText(24_400)).toBe('24 KB')
  })

  it('shows the first line of the work done', () => {
    expect(entryExcerpt({ payload: { workDone: 'Poured the slab.\nCured overnight.' } })).toBe(
      'Poured the slab.',
    )
  })

  it('shows the chip only while something waits', () => {
    expect(chipWords([])).toBeNull()
    expect(chipWords([entry, entry])).toEqual({
      text: '2 queued',
      short: '2',
      label: '2 entries waiting to sync',
    })
    expect(chipWords([{ status: 'paused' }])?.text).toBe('Sign in to sync')
  })

  it('says what each entry is doing', () => {
    expect(entryState(entry, undefined, false).text).toBe('Waiting for signal')
    expect(entryState(entry, { photo: 2, of: 3 }, true).text).toBe('Sending photo 2 of 3')
    expect(entryState(entry, { paused: true }, true).text).toBe(
      "Upload paused. It will continue when you're back online.",
    )
    const failed = { ...entry, attempts: 1, nextAttemptAt: Date.parse('2026-11-30T07:20:00Z') }
    expect(entryState(failed, undefined, true)).toMatchObject({ retry: true, tone: 'amber' })
  })
})
