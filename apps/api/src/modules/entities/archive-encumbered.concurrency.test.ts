import { recordEncumbranceInput } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { recordEncumbrance } from '@/modules/land/encumbrances.service'
import { addParcel, recordCaveat } from '@/modules/land/land.test-world'
import { createMemoryStorage } from '@/storage/memory-driver'
import { uniqueSuffix } from '@/test/db'
import {
  contextFor,
  createEntity,
  createMember,
  createOrganization,
  createParcel,
  createReadyFile,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { archiveEntity } from './entities.service'

// Real commits on separate pool connections: archiving a company racing a write that puts an
// active encumbrance under it. Whichever holds the company row first, the other waits for it and
// sees what it did (the FOR SHARE in assertEntityActiveLocked and loadActiveEntity).

async function freshOrg() {
  const org = await createOrganization(db, { name: `Race archive ${uniqueSuffix()}`.slice(0, 80) })
  await createEntity(db, org, { name: 'Race Holdings Ltd', type: 'holding' })
  const entity = await createEntity(db, org, { name: 'Parkview Estates Ltd' })
  const ngozi = await createMember(db, org, { role: 'land_legal', name: 'Ngozi Adeyemi' })
  const storage = createMemoryStorage()
  const file = async () => (await createReadyFile(db, org, { uploadedBy: ngozi.user, storage })).id
  const client = (user = ngozi.user) =>
    clientAs(db, user, { storage, activeOrganizationId: org.id }).client
  return { org, entity, ngozi, storage, file, client }
}

/** A transaction that runs `work`, then stays open until `release()`. */
function heldOpen(
  work: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<void>,
) {
  let release = () => {}
  let ready = () => {}
  const gate = new Promise<void>((r) => {
    release = r
  })
  const done = new Promise<void>((r) => {
    ready = r
  })
  const committed = db.transaction(async (tx) => {
    await work(tx)
    ready()
    await gate
  })
  return { done, release, committed }
}

/** True if `p` is still pending after `ms`: it is waiting on a lock. */
async function stillWaiting(p: Promise<unknown>, ms = 300): Promise<boolean> {
  let settled = false
  void p.then(
    () => {
      settled = true
    },
    () => {
      settled = true
    },
  )
  await new Promise((r) => setTimeout(r, ms))
  return !settled
}

describe('archiving a company racing an encumbrance', () => {
  it('refuses the archive once a recording that held the company commits', async () => {
    const w = await freshOrg()
    const parcel = await createParcel(db, w.org, { entityId: w.entity.id })
    const fileId = await w.file()
    const record = heldOpen(async (tx) => {
      const ctx = await contextFor(tx, w.ngozi.user, w.org, w.storage)
      await recordEncumbrance(ctx, recordEncumbranceInput.parse(recordCaveat(parcel.id, fileId)))
    })
    await record.done
    const archive = w.client(w.org.owner).entities.archive({ id: w.entity.id })
    const outcome = archive.catch((e: unknown) => e)
    expect(await stillWaiting(outcome)).toBe(true)
    record.release()
    await record.committed
    expect(await outcome).toMatchObject({
      code: 'CONFLICT',
      data: { reason: 'entity_encumbered', count: 1 },
    })
  })

  it('refuses a recording that waited on an archive', async () => {
    const w = await freshOrg()
    const parcel = await createParcel(db, w.org, { entityId: w.entity.id })
    const fileId = await w.file()
    const archive = heldOpen(async (tx) => {
      await archiveEntity(await contextFor(tx, w.org.owner, w.org), w.entity.id)
    })
    await archive.done
    const outcome = w
      .client()
      .land.encumbrances.record(recordCaveat(parcel.id, fileId))
      .catch((e: unknown) => e)
    expect(await stillWaiting(outcome)).toBe(true)
    archive.release()
    await archive.committed
    expect(await outcome).toMatchObject({ code: 'CONFLICT', data: { reason: 'entity_archived' } })
  })

  it('refuses a new parcel under a company that was being archived', async () => {
    const w = await freshOrg()
    const archive = heldOpen(async (tx) => {
      await archiveEntity(await contextFor(tx, w.org.owner, w.org), w.entity.id)
    })
    await archive.done
    const outcome = w
      .client()
      .land.parcels.create(addParcel(w.entity.id))
      .catch((e: unknown) => e)
    expect(await stillWaiting(outcome)).toBe(true)
    archive.release()
    await archive.committed
    expect(await outcome).toMatchObject({ code: 'CONFLICT', data: { reason: 'entity_archived' } })
  })
})
