import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { gate, pidOf } from '@/modules/ledger/catch-up/catch-up.committed.test-world'
import { lockKycIds } from '@/pii/rotation'
import { createOrganization, createVendor } from '@/test/factories'
import { clientAs } from '@/test/router-client'

// Sealing a vendor's tax ID against a key rotation, on real connections (decision 0081, review):
// the seal takes the organization's KYC ID lock first, as KYC saves and rotation do, so it waits
// for a rotation in progress and is sealed under the key that rotation leaves active.

const T = { timeout: 120_000 }

async function committed() {
  return db.transaction(async (tx) => {
    const org = await createOrganization(tx)
    const ade = await createVendor(tx, org, {
      name: 'Ade Okafor',
      kind: 'individual',
      vatRegistered: false,
    })
    return { org, ade }
  })
}

/** Waits until some backend is blocked by `holder` (10 s at most). */
async function blockedBy(holder: number) {
  for (let i = 0; i < 500; i++) {
    const { rows } = await db.execute(sql`select 1 from pg_stat_activity
      where wait_event_type = 'Lock' and ${holder}::int = any(pg_blocking_pids(pid))`)
    if (rows.length) return
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error('nothing ever waited on the lock holder')
}

const input = (vendorId: string, action: 'set' | 'keep') => ({
  vendorId,
  version: 1,
  resident: true,
  state: 'Lagos' as const,
  smallBusiness: false,
  taxId:
    action === 'set'
      ? { action: 'set' as const, form: 'nin' as const, number: '58203917465' }
      : { action: 'keep' as const },
})

describe('a vendor tax ID sealed during a key rotation', () => {
  it('waits for the rotation’s lock before sealing', T, async () => {
    const w = await committed()
    const held = gate()
    const release = gate()
    let holder = 0
    // Stands in for rotateDataKey, which takes the same lock before it re-seals anything.
    const rotation = db.transaction(async (t) => {
      holder = await pidOf(t)
      await lockKycIds(t, w.org.id)
      held.open()
      await release.opened
    })
    await held.opened
    const tax = clientAs(db, w.org.owner).client.finance.vendorTax
    let sealed = false
    const update = tax.update(input(w.ade.id, 'set')).then((r) => {
      sealed = true
      return r
    })
    await blockedBy(holder)
    expect(sealed).toBe(false)
    release.open()
    await rotation
    expect((await update).taxId).toEqual({ form: 'nin', last4: '7465' })
  })

  it('takes no lock when the tax ID is kept', T, async () => {
    const w = await committed()
    const held = gate()
    const release = gate()
    const rotation = db.transaction(async (t) => {
      await lockKycIds(t, w.org.id)
      held.open()
      await release.opened
    })
    await held.opened
    const tax = clientAs(db, w.org.owner).client.finance.vendorTax
    // Finishes while the lock is still held.
    expect((await tax.update(input(w.ade.id, 'keep'))).version).toBe(2)
    release.open()
    await rotation
  })
})
