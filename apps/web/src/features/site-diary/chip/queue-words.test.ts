import { describe, expect, it } from 'vitest'
import { HALIMA, newDelivery, newEntry } from '../outbox/outbox.test-helpers'
import type { DiaryEntry, GoodsEntry } from '../outbox/types'
import { chipWords, entryExcerpt, entryMeta, entryState, entryTitle, sizeText } from './queue-words'

const now = new Date('2026-11-30T12:00:00Z')
const entry: DiaryEntry = {
  ...newEntry(HALIMA),
  kind: 'diary',
  waited: false,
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
    expect(entryTitle({ ...entry, label: { ...entry.label, areaName: null } })).toBe(
      'Diary · Site-wide',
    )
    expect(entryMeta(entry, now)).toBe('Victoria Gardens Phase 2 · 2 photos · saved 08:14')
    expect(entryMeta({ ...entry, bytes: 6_200_000 }, now)).toBe(
      'Victoria Gardens Phase 2 · 2 photos · 6.2 MB · saved 08:14',
    )
    expect(sizeText(24_400)).toBe('24 KB')
  })

  it('shows the first line of the work done', () => {
    const payload = { ...entry.payload, workDone: 'Poured the slab.\nCured overnight.' }
    expect(entryExcerpt({ ...entry, payload })).toBe('Poured the slab.')
  })

  it('shows the chip only while something waits', () => {
    expect(chipWords([])).toBeNull()
    expect(chipWords([entry, entry])).toEqual({
      text: '2 queued',
      short: '2',
      label: '2 entries waiting to sync',
      tone: 'amber',
    })
    expect(chipWords([{ status: 'paused', kind: 'diary' }])?.text).toBe('Sign in to sync')
  })

  it('names a delivery by its PO, with its photo size, and counts it on the chip', () => {
    const delivery: GoodsEntry = {
      ...entry,
      ...newDelivery(HALIMA),
      savedAt: '2026-11-30T07:14:00Z',
      photoCount: 1,
      bytes: 412_000,
    }
    expect(entryTitle(delivery)).toBe('Delivery · PO-0007')
    expect(entryExcerpt(delivery)).toBe('BUA Distributors Ltd · 1,200 bags Cement 42.5R')
    expect(entryMeta(delivery, now)).toBe(
      'Victoria Gardens Phase 2 · 1 photo · 0.4 MB · saved 08:14',
    )
    expect(chipWords([entry, delivery])?.label).toBe('1 entry and 1 delivery waiting to sync')
    expect(chipWords([entry, { ...delivery, status: 'refused' }])).toMatchObject({
      text: '1 not sent',
      label: '1 delivery not sent. Review',
      tone: 'rose',
    })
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
