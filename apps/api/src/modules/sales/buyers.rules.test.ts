import {
  createBuyerInput,
  duplicateOverride,
  updateBuyerInput,
  updateVendorInput,
} from '@vento/shared'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, contacts } from '@/db/schema'
import { updateVendor } from '@/modules/projects/vendors.service'
import { withRollback } from '@/test/db'
import { createBuyer, createOrganization, createVendor } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { createBuyer as addBuyer, archiveBuyer, restoreBuyer, updateBuyer } from './buyers.service'
import { buyersWorld, newBuyer } from './buyers.test-world'

// Gaps in the buyer rules (Sales slice 2 plan §11), against real Postgres: the duplicate check's
// keys and overrides, Use existing, and archive and restore.

const STORED_AS = [
  '0803 000 4101',
  '803 000 4101',
  '2348030004101',
  '00234 803 000 4101',
  '+234 (803) 000-4101',
]

describe('the duplicate check keys', () => {
  it.each(STORED_AS)('finds a contact whose phone was typed as "%s"', (typed) =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const bua = await createVendor(tx, w.org, { phone: typed })
      await expect(
        addBuyer(await w.ctx(w.grace.user), newBuyer({ phone: '+2348030004101' })),
      ).rejects.toMatchObject({
        data: { reason: 'possible_duplicate', matches: [{ id: bua.id, matchedOn: ['phone'] }] },
      })
    }),
  )

  it('does not match a number that differs by one digit', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      await createVendor(tx, w.org, { phone: '0803 000 4101' })
      const b = await addBuyer(await w.ctx(w.grace.user), newBuyer({ phone: '+2348030004102' }))
      expect(b.name).toBe('Ifeoma Nnaji')
    }))

  it('matches an email whatever its case, and a buyer by the same email', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org, { email: 'Chidi.Eze@Example.com' })
      await expect(
        addBuyer(
          await w.ctx(w.grace.user),
          newBuyer({ phone: '+447700911222', email: 'chidi.eze@example.COM' }),
        ),
      ).rejects.toMatchObject({
        data: { reason: 'possible_duplicate', matches: [{ id: chidi.id, matchedOn: ['email'] }] },
      })
    }))

  it('still matches a buyer whose role is archived', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org, { phone: '+447911123456' })
      await archiveBuyer(await w.ctx(w.org.owner), chidi.id)
      await expect(
        addBuyer(await w.ctx(w.grace.user), newBuyer({ phone: '+447911123456' })),
      ).rejects.toMatchObject({ data: { reason: 'possible_duplicate' } })
    }))
})

describe('Create anyway', () => {
  it('needs a reason of at least three characters; the contacts may be none (all hidden)', () => {
    const base = { contactIds: ['01936f1e-8b2a-7c3d-9e4f-5a6b7c8d9e0f'] }
    expect(duplicateOverride.safeParse({ ...base, reason: '' }).success).toBe(false)
    expect(duplicateOverride.safeParse({ ...base, reason: '  a ' }).success).toBe(false)
    expect(duplicateOverride.safeParse({ ...base, reason: 'Her brother' }).success).toBe(true)
    expect(duplicateOverride.safeParse({ reason: 'Her brother', contactIds: [] }).success).toBe(
      true,
    )
    expect(duplicateOverride.safeParse({ reason: '', contactIds: [] }).success).toBe(false)
  })

  it('still refuses when the override names the wrong contact, or only one of two matches', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const bua = await createVendor(tx, w.org, { phone: '0803 000 4101' })
      const chidi = await createBuyer(tx, w.org, { email: 'ifeoma.nnaji@example.com' })
      const ctx = await w.ctx(w.grace.user)
      const input = { phone: '+2348030004101' }
      const stranger = (await createOrganization(tx)).owner.id
      await expect(
        addBuyer(
          ctx,
          newBuyer({
            ...input,
            duplicateOverride: { reason: 'Different', contactIds: [stranger] },
          }),
        ),
      ).rejects.toMatchObject({ data: { reason: 'possible_duplicate' } })
      await expect(
        addBuyer(
          ctx,
          newBuyer({ ...input, duplicateOverride: { reason: 'Different', contactIds: [bua.id] } }),
        ),
      ).rejects.toMatchObject({
        data: { reason: 'possible_duplicate', matches: [{ id: bua.id }, { id: chidi.id }] },
      })
      const both = { reason: 'Two people', contactIds: [bua.id, chidi.id] }
      await expect(
        addBuyer(ctx, newBuyer({ ...input, duplicateOverride: both })),
      ).resolves.toMatchObject({ name: 'Ifeoma Nnaji' })
    }))

  it('also guards an edit that changes the phone to someone elses', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      await createVendor(tx, w.org, { phone: '0803 000 4101' })
      const chidi = await createBuyer(tx, w.org)
      const edit = updateBuyerInput.parse({
        id: chidi.id,
        expectedVersion: 1,
        phone: '+2348030004101',
      })
      await expect(updateBuyer(await w.ctx(w.grace.user), edit)).rejects.toMatchObject({
        data: { reason: 'possible_duplicate' },
      })
      const [row] = await tx.select().from(contacts).where(eq(contacts.id, chidi.id))
      expect(row?.phone).toBe('+447911123456')
    }))
})

describe('Use existing', () => {
  it('fills the blank city and email from the sheet, keeps the stored country and says so', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const bua = await createVendor(tx, w.org, { phone: '0803 000 4101' })
      await tx
        .update(contacts)
        .set({ country: 'GH', timeZone: 'Africa/Accra' })
        .where(eq(contacts.id, bua.id))
      const b = await addBuyer(
        await w.ctx(w.grace.user),
        createBuyerInput.parse({
          contactId: bua.id,
          country: 'NG',
          city: 'Accra',
          email: 'sales@bua.ng',
        }),
      )
      expect(b).toMatchObject({
        country: 'GH',
        city: 'Accra',
        email: 'sales@bua.ng',
        timeZone: 'Africa/Accra',
        kept: ['country'],
      })
    }))

  it('refuses a contact with no phone, and one the viewer cannot add', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const noPhone = await createVendor(tx, w.org, { phone: null })
      await expect(
        addBuyer(
          await w.ctx(w.grace.user),
          createBuyerInput.parse({ contactId: noPhone.id, country: 'NG' }),
        ),
      ).rejects.toMatchObject({ data: { reason: 'phone_invalid' } })
      await expect(
        clientAs(tx, w.viewer.user).client.sales.buyers.create({
          contactId: noPhone.id,
          country: 'NG',
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }))

  it('refuses a filled-in email that another contact already uses', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const bua = await createVendor(tx, w.org, { phone: '0803 000 4101' })
      const other = await createBuyer(tx, w.org, { email: 'sales@bua.ng' })
      await expect(
        addBuyer(
          await w.ctx(w.grace.user),
          createBuyerInput.parse({ contactId: bua.id, country: 'NG', email: 'SALES@bua.ng' }),
        ),
      ).rejects.toMatchObject({
        data: { reason: 'possible_duplicate', matches: [{ id: other.id }] },
      })
    }))
})

describe('archiving and restoring a buyer', () => {
  it('leaves the Buyers list but not Contacts, and comes back on restore', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org)
      const { client } = clientAs(tx, w.org.owner)
      await client.sales.buyers.archive({ id: chidi.id })
      expect((await client.sales.buyers.list({})).items).toEqual([])
      expect((await client.sales.buyers.list({ archived: true })).items).toHaveLength(1)
      expect((await client.sales.contacts.list({})).items).toHaveLength(1)
      await client.sales.buyers.restore({ id: chidi.id })
      expect((await client.sales.buyers.list({})).items).toHaveLength(1)
    }))

  it('makes a sheet opened before an archive and restore stale', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org)
      await archiveBuyer(await w.ctx(w.org.owner), chidi.id)
      await restoreBuyer(await w.ctx(w.org.owner), chidi.id)
      await expect(
        updateBuyer(
          await w.ctx(w.grace.user),
          updateBuyerInput.parse({ id: chidi.id, expectedVersion: 1, city: 'Leeds' }),
        ),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'stale' } })
    }))

  it('needs Sales delete: Grace may edit but not archive, and a viewer neither', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org)
      for (const user of [w.viewer.user, w.kunle.user]) {
        const { client } = clientAs(tx, user)
        await expect(client.sales.buyers.archive({ id: chidi.id })).rejects.toMatchObject({
          code: 'FORBIDDEN',
        })
      }
      expect(
        await tx.select().from(auditEvents).where(eq(auditEvents.action, 'sales.buyer.archived')),
      ).toHaveLength(0)
    }))

  it('writes one event per real change, not per call', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org)
      const owner = await w.ctx(w.org.owner)
      await restoreBuyer(owner, chidi.id)
      await archiveBuyer(owner, chidi.id)
      await archiveBuyer(owner, chidi.id)
      await restoreBuyer(owner, chidi.id)
      const rows = await tx.select().from(auditEvents).where(eq(auditEvents.targetId, chidi.id))
      expect(rows.map((r) => r.action).sort()).toEqual([
        'sales.buyer.archived',
        'sales.buyer.restored',
      ])
    }))
})

describe('the vendor sheet beside an archived buyer', () => {
  it('keeps the buyer role and profile when the vendor is saved', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const bua = await createVendor(tx, w.org, { phone: '0803 000 4101' })
      const owner = await w.ctx(w.org.owner)
      await addBuyer(owner, createBuyerInput.parse({ contactId: bua.id, country: 'NG' }))
      await archiveBuyer(owner, bua.id)
      await updateVendor(
        owner,
        updateVendorInput.parse({
          id: bua.id,
          expectedVersion: 2,
          roles: ['contractor'],
        }),
      )
      const [row] = await tx.select().from(contacts).where(eq(contacts.id, bua.id))
      expect([...(row?.roles ?? [])].sort()).toEqual(['buyer', 'contractor'])
    }))
})
