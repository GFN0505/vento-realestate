import { createBuyerInput, updateBuyerInput, updateVendorInput } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { auditEvents, buyerKyc, contacts } from '@/db/schema'
import { isGuardViolation } from '@/lib/errors'
import { updateVendor } from '@/modules/projects/vendors.service'
import { withRollback } from '@/test/db'
import {
  createBuyer,
  createCustomRole,
  createMember,
  createVendor,
  setStage,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { createBuyer as addBuyer, archiveBuyer, restoreBuyer, updateBuyer } from './buyers.service'
import { type BuyersWorld, buyersWorld, newBuyer } from './buyers.test-world'
import { contactDetail } from './contacts-read'

// Buyers (Sales slice 2 plan §11 *Services*), against real Postgres.

const events = (tx: DbOrTx, id: string) =>
  tx.select().from(auditEvents).where(eq(auditEvents.targetId, id)).orderBy(auditEvents.createdAt)

/** A member whose custom role has Sales (and Compliance view) but nothing in Projects. */
async function salesOnly(tx: DbOrTx, w: BuyersWorld, name: string) {
  const role = await createCustomRole(tx, w.org, {
    name,
    permissions: { sales: ['view', 'create', 'edit'], compliance: ['view'] },
  })
  return createMember(tx, w.org, { role: 'sales', roleId: role.id, name })
}

describe('adding a buyer', () => {
  it('adds a person with the segment worked out from the country', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const b = await addBuyer(await w.ctx(w.grace.user), newBuyer())
      expect(b).toMatchObject({
        name: 'Ifeoma Nnaji',
        roles: ['buyer'],
        phone: '+447700900123',
        country: 'GB',
        segment: 'diaspora_uk',
        timeZone: 'Europe/London',
        kept: [],
        buyer: { archivedAt: null, sharedFieldsLocked: null },
      })
      const [kyc] = await tx.select().from(buyerKyc).where(eq(buyerKyc.contactId, b.id))
      expect(kyc?.status).toBe('not_collected')
      const [created] = await events(tx, b.id)
      expect(created).toMatchObject({
        action: 'sales.buyer.created',
        targetType: 'buyer',
        after: { name: 'Ifeoma Nnaji', phone: 'Added', email: 'Added', segment: 'Diaspora · UK' },
        metadata: { existingContact: false, rolesAfter: ['Buyer'] },
      })
    }))

  it('adds a company with its RC number', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const b = await addBuyer(
        await w.ctx(w.grace.user),
        newBuyer({
          kind: 'company',
          name: 'Ebube Holdings Ltd',
          phone: '+23412704455',
          email: null,
          country: 'NG',
          rcNumber: '1567234',
        }),
      )
      expect(b).toMatchObject({ kind: 'company', rcNumber: 'RC 1567234', segment: 'local' })
    }))

  it('needs a time zone for the US, and takes one of its own', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const ctx = await w.ctx(w.grace.user)
      await expect(addBuyer(ctx, newBuyer({ country: 'US' }))).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'time_zone_needed' },
      })
      await expect(
        addBuyer(ctx, newBuyer({ country: 'US', timeZone: 'Europe/London' })),
      ).rejects.toMatchObject({ data: { reason: 'time_zone_needed' } })
      const b = await addBuyer(ctx, newBuyer({ country: 'US', timeZone: 'America/Chicago' }))
      expect(b).toMatchObject({ segment: 'diaspora_us', timeZone: 'America/Chicago' })
    }))

  it("matches a vendor's loosely typed phone, showing only roles the viewer may see", () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const bua = await createVendor(tx, w.org, { phone: '0803 000 4101' })
      const asGrace = addBuyer(await w.ctx(w.grace.user), newBuyer({ phone: '+2348030004101' }))
      // Grace (sales) can see Projects: vendor is a role she may see.
      await expect(asGrace).rejects.toMatchObject({
        code: 'CONFLICT',
        data: {
          reason: 'possible_duplicate',
          matches: [
            { id: bua.id, name: 'BUA Distributors Ltd', matchedOn: ['phone'], roles: ['vendor'] },
          ],
        },
      })
      const agent = await salesOnly(tx, w, 'Sales only')
      await expect(
        addBuyer(await w.ctx(agent.user), newBuyer({ phone: '+2348030004101' })),
      ).rejects.toMatchObject({
        data: { matches: [{ id: null, name: null, roles: [], canOpen: false }] },
      })
    }))

  it('creates anyway with no contacts named when every match is hidden from the caller', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      await createVendor(tx, w.org, { phone: '0803 000 4101' })
      const agent = await salesOnly(tx, w, 'Sales only')
      const b = await addBuyer(
        await w.ctx(agent.user),
        newBuyer({
          phone: '+2348030004101',
          duplicateOverride: { reason: 'A different Musa Bello', contactIds: [] },
        }),
      )
      expect(b.roles).toEqual(['buyer'])
    }))

  it('refuses an empty override when a match the caller can see is not named', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      await createVendor(tx, w.org, { phone: '0803 000 4101' })
      await expect(
        addBuyer(
          await w.ctx(w.grace.user),
          newBuyer({
            phone: '+2348030004101',
            duplicateOverride: { reason: 'A different Musa Bello', contactIds: [] },
          }),
        ),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'possible_duplicate' } })
    }))

  it('creates anyway with a reason, auditing ids and keys only', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const bua = await createVendor(tx, w.org, { phone: '0803 000 4101' })
      const b = await addBuyer(
        await w.ctx(w.grace.user),
        newBuyer({
          phone: '+2348030004101',
          duplicateOverride: { reason: "Her brother's shop line", contactIds: [bua.id] },
        }),
      )
      const overridden = (await events(tx, b.id)).find(
        (e) => e.action === 'sales.buyer.duplicate_overridden',
      )
      expect(overridden?.metadata).toEqual({
        reason: "Her brother's shop line",
        matchedContactIds: [bua.id],
        matchedOn: ['phone'],
      })
      expect(JSON.stringify(overridden)).not.toContain('8030004101')
    }))

  it('refuses to override an RC number match', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const bua = await createVendor(tx, w.org, { rcNumber: 'RC 1567234' })
      const company = newBuyer({ kind: 'company', name: 'Ebube Holdings', rcNumber: '1567234' })
      const ctx = await w.ctx(w.grace.user)
      await expect(addBuyer(ctx, company)).rejects.toMatchObject({
        data: {
          reason: 'possible_duplicate',
          matches: [{ matchedOn: ['rc_number'], canCreateAnyway: false }],
        },
      })
      await expect(
        addBuyer(ctx, {
          ...company,
          duplicateOverride: { reason: 'Different firm', contactIds: [bua.id] },
        }),
      ).rejects.toMatchObject({ data: { reason: 'rc_number_taken' } })
    }))

  it('uses an existing vendor: adds the role, fills blanks only and says what it kept', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const bua = await createVendor(tx, w.org, { phone: '0803 000 4101' })
      await tx.update(contacts).set({ email: 'sales@bua.ng' }).where(eq(contacts.id, bua.id))
      const b = await addBuyer(
        await w.ctx(w.grace.user),
        createBuyerInput.parse({ contactId: bua.id, country: 'NG', email: 'other@bua.ng' }),
      )
      expect(b).toMatchObject({
        roles: ['vendor', 'buyer'],
        email: 'sales@bua.ng',
        country: 'NG',
        timeZone: 'Africa/Lagos',
        kept: ['email'],
      })
      const [created] = await events(tx, bua.id)
      expect(created?.metadata).toMatchObject({
        existingContact: true,
        rolesBefore: ['Vendor'],
        rolesAfter: ['Vendor', 'Buyer'],
      })
    }))

  it('refuses a contact that is already a buyer', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org)
      await expect(
        addBuyer(await w.ctx(w.grace.user), createBuyerInput.parse({ contactId: chidi.id })),
      ).rejects.toMatchObject({
        data: { reason: 'already_buyer', contact: { id: chidi.id, name: 'Chidi Eze' } },
        message: 'Chidi Eze is already a buyer. Open Chidi Eze.',
      })
    }))
})

describe('editing a buyer', () => {
  it('changes the country and moves the segment and zone with it', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org)
      const after = await updateBuyer(
        await w.ctx(w.grace.user),
        updateBuyerInput.parse({ id: chidi.id, expectedVersion: 1, country: 'AE', city: 'Dubai' }),
      )
      expect(after).toMatchObject({ segment: 'diaspora_uae', timeZone: 'Asia/Dubai', version: 2 })
      const [updated] = await events(tx, chidi.id)
      expect(updated?.before).toMatchObject({ country: 'GB', segment: 'Diaspora · UK' })
    }))

  it('locks shared fields for a sales member on a vendor contact, not for a whole-company admin', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const bua = await createVendor(tx, w.org, { phone: '0803 000 4101' })
      await addBuyer(
        await w.ctx(w.org.owner),
        createBuyerInput.parse({ contactId: bua.id, country: 'NG' }),
      )
      const grace = await w.ctx(w.grace.user)
      expect((await contactDetail(tx, grace, bua.id)).buyer?.sharedFieldsLocked).toBe(
        'BUA Distributors Ltd is also a vendor. Change its name and phone from Vendors.',
      )
      const rename = updateBuyerInput.parse({ id: bua.id, expectedVersion: 2, name: 'BUA Ltd' })
      await expect(updateBuyer(grace, rename)).rejects.toMatchObject({
        data: { reason: 'shared_fields_locked' },
      })
      const admin = await createMember(tx, w.org, { role: 'admin', name: 'Ope Martins' })
      await expect(updateBuyer(await w.ctx(admin.user), rename)).resolves.toMatchObject({
        name: 'BUA Ltd',
      })
    }))

  it("makes the vendor sheet stale after a buyer edit, naming the buyer's editor, and the reverse", () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const bua = await createVendor(tx, w.org, { phone: '0803 000 4101' })
      const owner = await w.ctx(w.org.owner)
      await addBuyer(owner, createBuyerInput.parse({ contactId: bua.id, country: 'NG' }))
      await updateBuyer(
        owner,
        updateBuyerInput.parse({ id: bua.id, expectedVersion: 2, city: 'Kano' }),
      )
      await expect(
        updateVendor(
          owner,
          updateVendorInput.parse({ id: bua.id, expectedVersion: 1, paymentTerms: '30 days' }),
        ),
      ).rejects.toMatchObject({ data: { reason: 'stale', changedByName: 'Olumide Bankole' } })
      await updateVendor(
        owner,
        updateVendorInput.parse({ id: bua.id, expectedVersion: 3, phone: '0803 000 4102' }),
      )
      await expect(
        updateBuyer(
          owner,
          updateBuyerInput.parse({ id: bua.id, expectedVersion: 3, city: 'Abuja' }),
        ),
      ).rejects.toMatchObject({ data: { reason: 'stale' } })
    }))

  it('checks vendor names when renaming a contact that is also a vendor', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      await createVendor(tx, w.org, { name: 'Dangote Cement Plc' })
      const bua = await createVendor(tx, w.org, { phone: '0803 000 4101' })
      const owner = await w.ctx(w.org.owner)
      await addBuyer(owner, createBuyerInput.parse({ contactId: bua.id, country: 'NG' }))
      await expect(
        updateBuyer(
          owner,
          updateBuyerInput.parse({ id: bua.id, expectedVersion: 2, name: 'dangote cement plc' }),
        ),
      ).rejects.toMatchObject({ data: { reason: 'name_taken' } })
    }))

  it('asks again on a phone change that matches someone', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      await createVendor(tx, w.org, { phone: '0803 000 4101' })
      const chidi = await createBuyer(tx, w.org)
      await expect(
        updateBuyer(
          await w.ctx(w.grace.user),
          updateBuyerInput.parse({ id: chidi.id, expectedVersion: 1, phone: '+2348030004101' }),
        ),
      ).rejects.toMatchObject({ data: { reason: 'possible_duplicate' } })
    }))

  it('archives and restores idempotently, keeping the KYC record', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org)
      const owner = await w.ctx(w.org.owner)
      expect((await archiveBuyer(owner, chidi.id)).archivedAt).not.toBeNull()
      expect((await archiveBuyer(owner, chidi.id)).archivedAt).not.toBeNull()
      await expect(
        updateBuyer(
          owner,
          updateBuyerInput.parse({ id: chidi.id, expectedVersion: 2, city: 'Leeds' }),
        ),
      ).rejects.toMatchObject({ data: { reason: 'buyer_archived' } })
      expect((await restoreBuyer(owner, chidi.id)).archivedAt).toBeNull()
      expect(await tx.select().from(buyerKyc).where(eq(buyerKyc.contactId, chidi.id))).toHaveLength(
        1,
      )
      const actions = (await events(tx, chidi.id)).map((e) => e.action).sort()
      expect(actions).toEqual(['sales.buyer.archived', 'sales.buyer.restored'])
    }))
})

describe('the vendor sheet beside a buyer (plan risk 2)', () => {
  it('keeps the buyer role when a vendor edit sends its own roles', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const bua = await createVendor(tx, w.org, { phone: '0803 000 4101' })
      const owner = await w.ctx(w.org.owner)
      await addBuyer(owner, createBuyerInput.parse({ contactId: bua.id, country: 'NG' }))
      const v = await updateVendor(
        owner,
        updateVendorInput.parse({
          id: bua.id,
          expectedVersion: 2,
          roles: ['vendor', 'contractor'],
        }),
      )
      expect(v.roles).toEqual(['vendor', 'contractor'])
      const [row] = await tx
        .select({ roles: contacts.roles })
        .from(contacts)
        .where(eq(contacts.id, bua.id))
      expect(row?.roles.sort()).toEqual(['buyer', 'contractor', 'vendor'])
    }))

  it('refuses buyer as a vendor role, and the guard refuses dropping it while the profile exists', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      expect(
        updateVendorInput.safeParse({
          id: '01936f1e-8b2a-7c3d-9e4f-5a6b7c8d9e0f',
          expectedVersion: 1,
          roles: ['buyer'],
        }).success,
      ).toBe(false)
      const chidi = await createBuyer(tx, w.org)
      const error = await tx
        .transaction((inner) =>
          inner
            .update(contacts)
            .set({ roles: ['vendor'] })
            .where(eq(contacts.id, chidi.id)),
        )
        .catch((e: unknown) => e)
      expect(isGuardViolation(error, 'contacts_roles_kept')).toBe(true)
    }))
})

describe('through the router', () => {
  it('answers not found from every buyer and KYC procedure while Sales is off', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org)
      await setStage(tx, 'sales', 'off')
      const { client } = clientAs(tx, w.org.owner)
      const at = { contactId: chidi.id, expectedVersion: 1 }
      const calls: [string, () => Promise<unknown>][] = [
        ['contacts.list', () => client.sales.contacts.list({})],
        ['contacts.get', () => client.sales.contacts.get({ id: chidi.id })],
        ['contacts.activity', () => client.sales.contacts.activity({ id: chidi.id })],
        ['contacts.match', () => client.sales.contacts.match({ phone: '+447911123456' })],
        ['buyers.list', () => client.sales.buyers.list({})],
        ['buyers.create', () => client.sales.buyers.create(newBuyer())],
        ['buyers.update', () => client.sales.buyers.update({ id: chidi.id, expectedVersion: 1 })],
        ['buyers.archive', () => client.sales.buyers.archive({ id: chidi.id })],
        ['buyers.restore', () => client.sales.buyers.restore({ id: chidi.id })],
        ['kyc.get', () => client.sales.kyc.get({ contactId: chidi.id })],
        ['kyc.save', () => client.sales.kyc.save({ ...at, occupation: 'Banker' })],
        ['kyc.verify', () => client.sales.kyc.verify(at)],
        ['kyc.flag', () => client.sales.kyc.flag({ ...at, note: 'Check' })],
        [
          'kyc.fileLink',
          () => client.sales.kyc.fileLink({ contactId: chidi.id, fileId: chidi.id }),
        ],
      ]
      for (const [name, call] of calls) {
        await expect(call(), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
    }))

  it('lets a viewer list buyers but not add one', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      await createBuyer(tx, w.org)
      const { client } = clientAs(tx, w.viewer.user)
      const list = await client.sales.buyers.list({})
      expect(list.items.map((b) => b.name)).toEqual(['Chidi Eze'])
      // The viewer role has Compliance view: KYC status shows.
      expect(list.items[0]?.kyc).toEqual({ status: 'not_collected', idExpired: false })
      await expect(client.sales.buyers.create(newBuyer())).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
    }))

  it('hides KYC status from a role without Compliance view, and refuses the KYC filter', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      await createBuyer(tx, w.org)
      const facility = await createMember(tx, w.org, { role: 'facility', name: 'Chinedu Eze' })
      const { client } = clientAs(tx, facility.user)
      const list = await client.sales.buyers.list({})
      expect(list).toMatchObject({ counts: null, items: [{ kyc: null }] })
      await expect(client.sales.buyers.list({ kyc: 'pending' })).rejects.toMatchObject({
        data: { reason: 'kyc_not_visible' },
      })
    }))

  it('finds buyers by name, email or the digits of their phone', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      await createBuyer(tx, w.org, { email: 'chidi.eze@gmail.com' })
      await createBuyer(tx, w.org, {
        name: 'Adaeze Okonkwo',
        phone: '+2348034127781',
        country: 'NG',
      })
      const { client } = clientAs(tx, w.grace.user)
      const names = async (q: string) =>
        (await client.sales.buyers.list({ q })).items.map((b) => b.name)
      expect(await names('adaeze')).toEqual(['Adaeze Okonkwo'])
      expect(await names('gmail')).toEqual(['Chidi Eze'])
      expect(await names('0803 412')).toEqual(['Adaeze Okonkwo'])
      expect(await names('7911')).toEqual(['Chidi Eze'])
    }))

  it('lists contacts by visible role, and a vendor-only contact is not found without Projects', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const bua = await createVendor(tx, w.org)
      await createBuyer(tx, w.org)
      const grace = clientAs(tx, w.grace.user).client
      expect((await grace.sales.contacts.list({})).items.map((c) => c.name)).toEqual([
        'BUA Distributors Ltd',
        'Chidi Eze',
      ])
      expect((await grace.sales.contacts.list({ role: 'buyer' })).total).toBe(1)
      const agent = await salesOnly(tx, w, 'No projects')
      const limited = clientAs(tx, agent.user).client
      expect((await limited.sales.contacts.list({ role: 'vendor' })).total).toBe(0)
      await expect(limited.sales.contacts.get({ id: bua.id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))

  it("shows a contact's buyer events in its Activity, and KYC events only with Compliance view", () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const b = await addBuyer(await w.ctx(w.grace.user), newBuyer())
      await tx.insert(auditEvents).values({
        organizationId: w.org.id,
        actorUserId: w.grace.user.id,
        actorName: 'Grace Umeh',
        action: 'sales.kyc.saved',
        targetType: 'buyer',
        targetId: b.id,
      })
      const grace = clientAs(tx, w.grace.user).client
      expect((await grace.sales.contacts.activity({ id: b.id })).items.map((e) => e.what)).toEqual([
        'Saved KYC details',
        'Added a buyer',
      ])
      const facility = await createMember(tx, w.org, { role: 'facility' })
      const hidden = clientAs(tx, facility.user).client
      expect((await hidden.sales.contacts.activity({ id: b.id })).items.map((e) => e.what)).toEqual(
        ['Added a buyer'],
      )
      const rows = await tx
        .select()
        .from(auditEvents)
        .where(and(eq(auditEvents.targetId, b.id), eq(auditEvents.action, 'sales.buyer.created')))
      expect(rows).toHaveLength(1)
    }))
})
