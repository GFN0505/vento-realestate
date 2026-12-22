import { beforeEach, describe, expect, it } from 'vitest'
import { closeSiteDb } from './db'
import {
  countForUser,
  dropPhoto,
  entryPhotos,
  listEntries,
  removeEntry,
  saveEntry,
  updateEntry,
} from './outbox'
import { freshPhone, HALIMA, KUNLE, newEntry, photo } from './outbox.test-helpers'

beforeEach(freshPhone)

describe('outbox', () => {
  it("keeps each person's entries apart: Kunle never sees Halima's", async () => {
    await saveEntry(newEntry(HALIMA), [photo()])
    await saveEntry(newEntry(KUNLE), [])
    expect((await listEntries(HALIMA)).map((e) => e.userId)).toEqual([HALIMA.userId])
    expect((await listEntries(KUNLE)).map((e) => e.userId)).toEqual([KUNLE.userId])
    expect(await countForUser(HALIMA.userId)).toEqual({ diary: 1, goods: 0 })
  })

  it('keeps entries in the order they were saved', async () => {
    const first = newEntry(HALIMA)
    const second = newEntry(HALIMA)
    await saveEntry(second, [])
    await saveEntry(first, [])
    expect((await listEntries(HALIMA)).map((e) => e.clientId)).toEqual([
      first.clientId,
      second.clientId,
    ])
  })

  it('survives a reload: a new connection still has the entry and its photos', async () => {
    const entry = newEntry(HALIMA)
    await saveEntry(entry, [photo(), photo()])
    await closeSiteDb()
    const [kept] = await listEntries(HALIMA)
    expect(kept).toMatchObject({ clientId: entry.clientId, photoCount: 2, status: 'waiting' })
    expect((await entryPhotos(entry.clientId)).map((p) => p.position)).toEqual([0, 1])
  })

  it('undoes a save before sending starts, photos and all', async () => {
    const entry = newEntry(HALIMA)
    await saveEntry(entry, [photo()])
    expect(await removeEntry(entry.clientId, { unlessSending: true })).toBe(true)
    expect(await listEntries(HALIMA)).toEqual([])
    expect(await entryPhotos(entry.clientId)).toEqual([])
  })

  it("doesn't undo an entry that is already sending", async () => {
    const entry = newEntry(HALIMA)
    await saveEntry(entry, [])
    await updateEntry(entry.clientId, { status: 'sending' })
    expect(await removeEntry(entry.clientId, { unlessSending: true })).toBe(false)
    expect(await countForUser(HALIMA.userId)).toEqual({ diary: 1, goods: 0 })
  })

  it('sends without a refused photo: it goes, and the issue no longer points at it', async () => {
    const entry = newEntry(HALIMA, {})
    entry.payload.issue = {
      type: 'safety',
      description: 'Scaffold missing toe boards',
      photoPosition: 1,
    }
    await saveEntry(entry, [photo(), photo()])
    await updateEntry(entry.clientId, {
      status: 'refused',
      refusal: { reason: 'photo', message: 'x', at: '2026-11-30T08:00:00Z' },
    })
    await dropPhoto(entry.clientId, 1)
    const [kept] = await listEntries(HALIMA)
    expect(kept).toMatchObject({ status: 'waiting', refusal: null, photoCount: 1 })
    expect(kept?.kind === 'diary' && kept.payload.issue?.photoPosition).toBeNull()
  })
})
