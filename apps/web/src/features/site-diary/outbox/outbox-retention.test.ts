import { beforeEach, describe, expect, it } from 'vitest'
import {
  claimEntry,
  entryPhotos,
  getEntry,
  listEntries,
  purgeExpired,
  removeEntry,
  removeForUser,
  saveEntry,
  updateEntry,
} from './outbox'
import { freshPhone, HALIMA, KUNLE, newEntry, photo } from './outbox.test-helpers'

beforeEach(freshPhone)

const DAY = 86_400_000
const savedAt = (daysAgo: number, now: number) => new Date(now - daysAgo * DAY).toISOString()
const NOW = Date.UTC(2026, 11, 31, 8)

describe('retention', () => {
  it('deletes entries past the 30-day limit, with their photos, for everyone on the phone', async () => {
    const old = newEntry(HALIMA, { savedAt: savedAt(31, NOW) })
    const kunles = newEntry(KUNLE, { savedAt: savedAt(30.5, NOW) })
    const recent = newEntry(HALIMA, { savedAt: savedAt(29, NOW) })
    await saveEntry(old, [photo()])
    await saveEntry(kunles, [])
    await saveEntry(recent, [])

    expect(await purgeExpired(NOW)).toBe(2)

    expect((await listEntries(HALIMA)).map((e) => e.clientId)).toEqual([recent.clientId])
    expect(await listEntries(KUNLE)).toEqual([])
    expect(await entryPhotos(old.clientId)).toEqual([])
  })

  it('deletes a refused entry 7 days after it was refused', async () => {
    const refused = (daysAgo: number) => ({
      status: 'refused' as const,
      refusal: { reason: 'project_archived', message: 'Archived.', at: savedAt(daysAgo, NOW) },
    })
    const week = newEntry(HALIMA, { savedAt: savedAt(10, NOW) })
    const days = newEntry(HALIMA, { savedAt: savedAt(10, NOW) })
    await saveEntry(week, [])
    await saveEntry(days, [])
    await updateEntry(week.clientId, refused(8))
    await updateEntry(days.clientId, refused(6))

    await purgeExpired(NOW)

    expect((await listEntries(HALIMA)).map((e) => e.clientId)).toEqual([days.clientId])
  })

  it('leaves an entry that is being sent to finish', async () => {
    const old = newEntry(HALIMA, { savedAt: savedAt(31, NOW) })
    await saveEntry(old, [])
    await updateEntry(old.clientId, { status: 'sending' })
    expect(await purgeExpired(NOW)).toBe(0)
  })
})

describe('Remove from this phone', () => {
  it("deletes this person's entries and photos in one organization, never anyone else's", async () => {
    const other = { ...HALIMA, organizationId: '01938000-0000-7000-8000-0000000000f2' }
    const mine = newEntry(HALIMA)
    await saveEntry(mine, [photo()])
    await saveEntry(newEntry(other), [])
    await saveEntry(newEntry(KUNLE), [])

    expect(await removeForUser(HALIMA.userId, HALIMA.organizationId)).toBe(1)

    expect(await listEntries(HALIMA)).toEqual([])
    expect(await listEntries(other)).toHaveLength(1)
    expect(await listEntries(KUNLE)).toHaveLength(1)
    expect(await entryPhotos(mine.clientId)).toEqual([])
  })

  it('deletes them in every organization at sign-out, except one being sent', async () => {
    const sending = newEntry(HALIMA)
    await saveEntry(sending, [])
    await saveEntry(
      newEntry({ ...HALIMA, organizationId: '01938000-0000-7000-8000-0000000000f2' }),
      [],
    )
    await updateEntry(sending.clientId, { status: 'sending' })

    expect(await removeForUser(HALIMA.userId)).toBe(1)
    expect(await getEntry(sending.clientId)).toBeDefined()
  })
})

describe('taking an entry to send', () => {
  it('marks it sending, so Undo can no longer remove it', async () => {
    const entry = newEntry(HALIMA)
    await saveEntry(entry, [])
    expect(await claimEntry(entry.clientId)).toMatchObject({ status: 'sending' })
    expect(await removeEntry(entry.clientId, { unlessSending: true })).toBe(false)
  })

  it('finds nothing to send once Undo removed it, or once it was refused or paused', async () => {
    const undone = newEntry(HALIMA)
    const paused = newEntry(HALIMA)
    await saveEntry(undone, [])
    await saveEntry(paused, [])
    await removeEntry(undone.clientId, { unlessSending: true })
    await updateEntry(paused.clientId, { status: 'paused' })
    expect(await claimEntry(undone.clientId)).toBeNull()
    expect(await claimEntry(paused.clientId)).toBeNull()
  })
})
