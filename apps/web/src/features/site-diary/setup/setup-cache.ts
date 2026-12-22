import type { DiarySetup } from '@vento/shared'
import { markDeviceUser } from '@/lib/site-diary-device'
import { siteDb } from '../outbox/db'
import type { Owner } from '../outbox/types'

// What the entry form needs, kept on the phone per person and organization (decision 0031):
// the member's open projects with their areas and last worker counts, and the phrases. The
// receive form's open POs are kept beside it (features/goods/goods-setup.ts) and go with it. Read
// when the network fails, so the form opens with no signal. With the session snapshot it is the
// "offline start"; queued entries are never part of it.

export async function saveSetup(owner: Owner, setup: DiarySetup, now = new Date()) {
  const db = await siteDb()
  await db.put('setup', { ...owner, savedAt: now.toISOString(), setup })
  // Whatever this phone keeps for someone is cleared at sign-out and for anyone else (boot.ts).
  markDeviceUser(owner.userId)
}

/** A 401, 403 or 404 for the setup: what this phone kept for this person goes too. */
export async function forgetSetups(owner: Owner): Promise<void> {
  const db = await siteDb()
  const key: [string, string] = [owner.userId, owner.organizationId]
  const tx = db.transaction(['setup', 'goodsSetup'], 'readwrite')
  await Promise.all([
    tx.objectStore('setup').delete(key),
    tx.objectStore('goodsSetup').delete(key),
    tx.done,
  ])
}

export async function cachedSetup(owner: Owner): Promise<DiarySetup | null> {
  const db = await siteDb()
  const record = await db.get('setup', [owner.userId, owner.organizationId])
  return record?.setup ?? null
}

/**
 * Sign-out, a 401 or 403 from `me`, or an ended session: the snapshot and every setup go, so
 * nobody opens the form offline until they sign in again. Queued entries stay.
 */
export async function forgetOfflineStart(): Promise<void> {
  const db = await siteDb()
  const tx = db.transaction(['setup', 'goodsSetup', 'session'], 'readwrite')
  await Promise.all([
    tx.objectStore('setup').clear(),
    tx.objectStore('goodsSetup').clear(),
    tx.objectStore('session').clear(),
    tx.done,
  ])
  markDeviceUser(null)
}

/** A fresh `me` for this person: anyone else's snapshot and setup go (B never opens as A). */
export async function forgetOtherPeople(userId: string): Promise<void> {
  const db = await siteDb()
  const tx = db.transaction(['setup', 'goodsSetup', 'session'], 'readwrite')
  const session = tx.objectStore('session')
  const last = await session.get('last')
  const theirs = last !== undefined && last.me.user.id !== userId
  if (theirs) await session.delete('last')
  for (const name of ['setup', 'goodsSetup'] as const) {
    const store = tx.objectStore(name)
    for (const key of await store.getAllKeys()) {
      if (key[0] !== userId) await store.delete(key)
    }
  }
  await tx.done
  markDeviceUser(last && !theirs ? userId : null)
}
