import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { diaryEntries, diaryPhotos } from '@/db/schema'
import { createMemoryStorage, type MemoryStorage } from '@/storage/memory-driver'
import { uniqueSuffix } from '@/test/db'
import {
  createEntity,
  createMember,
  createOrganization,
  createPhotoFiles,
  createProject,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { entryInput } from './diary.test-world'

// Real commits on separate pool connections: the outbox retrying while the first save is still
// in flight. Each test makes its own organization, so its rows never meet another test's.

async function freshOrg() {
  const org = await createOrganization(db, { name: `Race diary ${uniqueSuffix()}`.slice(0, 80) })
  const entity = await createEntity(db, org, { name: 'Victoria Gardens Dev. Ltd' })
  const project = await createProject(db, org, { entityId: entity.id, status: 'in_construction' })
  const halima = await createMember(db, org, { role: 'project_manager', name: 'Halima Yusuf' })
  const storage = createMemoryStorage()
  const client = (user = halima.user) =>
    clientAs(db, user, { activeOrganizationId: org.id, storage }).client
  return { org, project, halima, storage, client }
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve = () => {}
  const promise = new Promise<void>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

/** The storage with its first `head` held until `release`, calling `reached` when it gets there. */
function gateFirstHead(
  storage: MemoryStorage,
  reached: () => void,
  release: Promise<void>,
): MemoryStorage {
  let gated = false
  return new Proxy(storage, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver)
      if (property !== 'head' || typeof value !== 'function') return value
      return async (...args: unknown[]) => {
        if (!gated) {
          gated = true
          reached()
          await release
        }
        return (value as (...a: unknown[]) => unknown).apply(target, args)
      }
    },
  })
}

const outcome = (r: PromiseSettledResult<unknown>) =>
  r.status === 'fulfilled'
    ? 'ok'
    : `${(r.reason as { code?: string }).code}:${(r.reason as { data?: { reason?: string } }).data?.reason ?? ''}`

describe('the site diary under concurrent requests', () => {
  it('stores one entry, with its photos once, for two saves of the same clientId at once', async () => {
    const w = await freshOrg()
    const files = await createPhotoFiles(db, w.org, {
      uploadedBy: w.halima.user,
      storage: w.storage,
    })
    const input = entryInput(w.halima.user, w.project.id, {
      photos: [
        {
          position: 0,
          ...files,
          takenAt: null,
          timeSource: null,
          location: null,
          locationSource: 'none',
        },
      ],
    })
    const results = await Promise.all([
      w.client().projects.diary.create(input),
      w.client().projects.diary.create(input),
    ])
    expect(results.map((r) => r.replayed).sort()).toEqual([false, true])
    expect(new Set(results.map((r) => r.entry.id)).size).toBe(1)
    const rows = await db
      .select()
      .from(diaryEntries)
      .where(eq(diaryEntries.clientId, input.clientId))
    expect(rows).toHaveLength(1)
    const photos = await db
      .select()
      .from(diaryPhotos)
      .where(eq(diaryPhotos.entryId, rows[0]?.id ?? ''))
    expect(photos).toHaveLength(1)
  })

  it('answers a retry whose photos the first save took meanwhile with the stored entry', async () => {
    const w = await freshOrg()
    const files = await createPhotoFiles(db, w.org, {
      uploadedBy: w.halima.user,
      storage: w.storage,
    })
    const input = entryInput(w.halima.user, w.project.id, {
      photos: [
        {
          position: 0,
          ...files,
          takenAt: null,
          timeSource: null,
          location: null,
          locationSource: 'none',
        },
      ],
    })
    // The retry has looked for the entry (none yet) and checked the first file when it stops
    // at the bucket; the first save then commits, so the thumbnail reads as taken.
    const reached = deferred()
    const release = deferred()
    const gated = gateFirstHead(w.storage, reached.resolve, release.promise)
    const retry = clientAs(db, w.halima.user, {
      activeOrganizationId: w.org.id,
      storage: gated,
    }).client.projects.diary.create(input)
    await reached.promise
    const first = await w.client().projects.diary.create(input)
    release.resolve()
    const again = await retry
    expect(first.replayed).toBe(false)
    expect(again).toMatchObject({ replayed: true, entry: { id: first.entry.id } })
  })

  it('lets an entry and an archive of its project race: the entry lands first, or is refused', async () => {
    const w = await freshOrg()
    for (let i = 0; i < 4; i++) {
      const project = await createProject(db, w.org, {
        entityId: w.project.entityId,
        name: `Race estate ${i}`,
        status: 'in_construction',
      })
      const [saved, archived] = await Promise.allSettled([
        w.client().projects.diary.create(entryInput(w.halima.user, project.id)),
        w.client(w.org.owner).projects.archive({ id: project.id }),
      ])
      expect(archived.status).toBe('fulfilled')
      expect(['ok', 'CONFLICT:project_archived']).toContain(outcome(saved))
    }
  })
})
