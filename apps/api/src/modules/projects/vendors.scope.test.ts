import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { createRegistration } from '@/test/factories'
import { certificateUpload, vendorCalls, vendorsWorld } from './vendors.test-world'

// Vendors are organization-wide (plan §6 *Scope*): members limited to companies (Funmi) or to
// projects (Halima) see every vendor and may add one, but changing a vendor or its
// registrations needs every company and project (owner decision B, question 6).

const READS_AND_QUOTES = new Set([
  'vendors.get',
  'vendors.certificateLink',
  // The library is open to everyone who can add to it (slice 3), a vendor's quote included.
  'rates.add (vendor)',
])

describe('vendors for members limited to companies or projects', () => {
  it.each(['halima', 'funmi'] as const)(
    'lets %s see and quote vendors, but not change them',
    (who) =>
      withRollback(async (tx) => {
        const w = await vendorsWorld(tx)
        const person = w[who]
        const client = w.as(person.user)
        const removable = await createRegistration(tx, w.org, w.bua, { number: 'R.55555' })
        const file = await certificateUpload(tx, w.org, person.user, w.storage)
        const calls = vendorCalls({
          vendor: w.bua.id,
          registration: removable.id,
          material: w.cement.id,
          file: file.id,
        })
        for (const [name, call] of calls) {
          const result = await call(client).then(
            () => 'allowed',
            (e: { data?: { reason?: string } }) => e.data?.reason ?? 'error',
          )
          expect({ name, result }).toEqual({
            name,
            result: READS_AND_QUOTES.has(name) ? 'allowed' : 'all_entities_required',
          })
        }
        expect((await client.projects.vendors.list({})).total).toBe(1)
        expect((await client.projects.vendors.options({})).total).toBe(1)
        expect(await client.projects.vendors.get({ id: w.bua.id })).toMatchObject({
          can: { edit: false, archive: false },
        })
      }),
  )

  it('lets them add a vendor, which then reads the same for everyone', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      const added = await w.as(w.halima.user).projects.vendors.create({
        kind: 'company',
        name: 'Lekki Building Supplies',
        roles: ['vendor'],
        trades: ['aggregates', 'cement_blocks'],
      })
      const seen = await w.as(w.funmi.user).projects.vendors.get({ id: added.id })
      expect(seen).toMatchObject({ name: 'Lekki Building Supplies', vatRegistered: false })
      expect(await w.client.projects.vendors.get({ id: added.id })).toMatchObject({
        can: { edit: true, archive: true },
      })
    }))

  it('counts each viewer’s scorecard and open POs only from projects in their scope', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      // No purchase orders before PR 4: every viewer sees none, through the same seam.
      for (const user of [w.halima.user, w.funmi.user, w.kunle.user]) {
        const detail = await w.as(user).projects.vendors.get({ id: w.bua.id })
        expect(detail).toMatchObject({
          scorecard: { basedOn: 0, onTimePercent: null, priceVsLibraryPercent: null },
          openPos: { count: 0, total: '0.00' },
        })
      }
    }))
})
