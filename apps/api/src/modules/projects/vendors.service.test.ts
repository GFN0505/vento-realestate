import { type CreateVendorInput, listVendorsInput } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, contacts, files, vendorProfiles } from '@/db/schema'
import { withRollback } from '@/test/db'
import {
  createMember,
  createOrganization,
  createReadyFile,
  createRegistration,
  createVendor,
  setStage,
} from '@/test/factories'
import { certificateUpload, TODAY, vendorsWorld } from './vendors.test-world'
import { listVendors, vendorDetail, vendorOptions } from './vendors-read'

const steel: CreateVendorInput = {
  kind: 'company',
  name: 'African Steel Mills',
  roles: ['vendor'],
  trades: ['steel'],
  vatRegistered: true,
}

describe('vendors', () => {
  it('adds a vendor as a contact with its profile, audited on the vendor', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      const v = await w.client.projects.vendors.create({
        ...steel,
        rcNumber: '7654321',
        paymentTerms: '30 days after delivery',
      })
      expect(v).toMatchObject({
        name: 'African Steel Mills',
        roles: ['vendor'],
        trades: ['steel'],
        rcNumber: 'RC 7654321',
        paymentTerms: '30 days after delivery',
        registration: null,
        registrations: [],
        scorecard: { basedOn: 0, onTimePercent: null },
        openPos: { count: 0, total: '0.00' },
        version: 1,
        can: { edit: true, archive: true },
      })
      const [contact] = await tx.select().from(contacts).where(eq(contacts.id, v.id))
      expect(contact).toMatchObject({ organizationId: w.org.id, roles: ['vendor'], version: 1 })
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(and(eq(auditEvents.organizationId, w.org.id), eq(auditEvents.targetId, v.id)))
      expect(event).toMatchObject({
        action: 'projects.vendor.created',
        targetType: 'vendor',
        targetLabel: 'African Steel Mills',
        after: { name: 'African Steel Mills', kind: 'Company', trades: ['Steel'] },
      })
    }))

  it('refuses a live vendor name in any case, naming the one to open', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      await expect(
        w.client.projects.vendors.create({ ...steel, name: 'bua distributors ltd' }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        message: "There's already a vendor called BUA Distributors Ltd. Open it instead.",
        data: { reason: 'name_taken', vendor: { id: w.bua.id, name: 'BUA Distributors Ltd' } },
      })
      // An archived vendor's name is free again.
      await createVendor(tx, w.org, { name: 'Old Blocks Ltd', archived: true })
      await expect(
        w.client.projects.vendors.create({ ...steel, name: 'Old Blocks Ltd' }),
      ).resolves.toMatchObject({ name: 'Old Blocks Ltd' })
    }))

  it('refuses an RC number a live contact already uses, however it is typed', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      await expect(
        w.client.projects.vendors.create({ ...steel, rcNumber: 'rc-1234567' }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        message: 'BUA Distributors Ltd already uses RC 1234567. Open it instead.',
        data: { reason: 'rc_number_taken', vendor: { id: w.bua.id } },
      })
    }))

  it('lets a viewer see vendors but not add one', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      const viewer = w.as(w.viewer.user)
      expect((await viewer.projects.vendors.list({})).total).toBe(1)
      await expect(viewer.projects.vendors.create(steel)).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'permission' },
      })
    }))

  it('is not found when procurement or the BoQ it needs is unavailable', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      await setStage(tx, 'projects.costs', 'off')
      await expect(w.client.projects.vendors.list({})).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await setStage(tx, 'projects.costs', 'internal')
      await setStage(tx, 'projects.procurement', 'off')
      await expect(w.client.projects.vendors.get({ id: w.bua.id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))
})

describe('editing vendors', () => {
  it('changes only the fields sent, bumps the version and audits before and after', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      const v = await w.client.projects.vendors.update({
        id: w.bua.id,
        expectedVersion: 1,
        trades: ['cement_blocks', 'aggregates'],
        tin: '',
        roles: ['vendor', 'contractor'],
      })
      expect(v).toMatchObject({
        name: 'BUA Distributors Ltd',
        trades: ['cement_blocks', 'aggregates'],
        roles: ['vendor', 'contractor'],
        tin: null,
        rcNumber: 'RC 1234567',
        version: 2,
      })
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.targetId, w.bua.id),
            eq(auditEvents.action, 'projects.vendor.updated'),
          ),
        )
      // The TIN is a personal detail (NDPA): the trail says it was removed, not what it was.
      expect(event?.before).toEqual({
        roles: ['Vendor'],
        trades: ['Cement and blocks'],
        tin: null,
      })
      expect(event?.after).toEqual({
        roles: ['Vendor', 'Contractor'],
        trades: ['Cement and blocks', 'Aggregates'],
        tin: 'Removed',
      })
    }))

  it('keeps contact details out of the audit trail, recording only that they changed', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      const created = await w.client.projects.vendors.create({
        ...steel,
        phone: '0805 000 2290',
        email: 'orders@steel.example',
        address: '12 Creek Road, Apapa',
      })
      await w.client.projects.vendors.update({
        id: created.id,
        expectedVersion: 1,
        phone: '0805 000 9999',
        email: '',
        paymentTerms: 'On delivery',
      })
      const events = await tx.select().from(auditEvents).where(eq(auditEvents.targetId, created.id))
      const stored = JSON.stringify(events.map((e) => [e.before, e.after, e.metadata]))
      for (const raw of ['0805', 'orders@steel.example', 'Creek Road']) {
        expect(stored).not.toContain(raw)
      }
      const updated = events.find((e) => e.action === 'projects.vendor.updated')
      expect(updated?.after).toEqual({
        phone: 'Changed',
        email: 'Removed',
        paymentTerms: 'On delivery',
      })
      expect(events.find((e) => e.action === 'projects.vendor.created')?.after).toMatchObject({
        phone: 'Added',
        email: 'Added',
        address: 'Added',
      })
    }))

  it('treats roles and trades as sets: a new order alone is no change', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      const both = await w.client.projects.vendors.update({
        id: w.bua.id,
        expectedVersion: 1,
        trades: ['cement_blocks', 'aggregates'],
      })
      const again = await w.client.projects.vendors.update({
        id: w.bua.id,
        expectedVersion: both.version,
        trades: ['aggregates', 'cement_blocks'],
      })
      expect(again.version).toBe(both.version)
    }))

  it('keeps no TIN for a person: their tax ID is their NIN, not stored yet', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      const refusal = {
        code: 'BAD_REQUEST',
        message:
          "Leave TIN blank for a person. A person's tax ID is their NIN, and we don't store it yet.",
      }
      // The form's own check answers first (the field message is the same sentence).
      await expect(
        w.client.projects.vendors.create({ ...steel, kind: 'individual', tin: '12345678-0001' }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      // Turning a company with a TIN into a person is refused by the service on the saved TIN.
      await expect(
        w.client.projects.vendors.update({ id: w.bua.id, expectedVersion: 1, kind: 'individual' }),
      ).rejects.toMatchObject({ ...refusal, data: { reason: 'tin_not_for_people' } })
      const person = await w.client.projects.vendors.update({
        id: w.bua.id,
        expectedVersion: 1,
        kind: 'individual',
        tin: '',
      })
      expect(person).toMatchObject({ kind: 'individual', tin: null })
    }))

  it('names only the last editor as stale, never someone who opened a certificate since', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      await w.as(w.org.owner).projects.vendors.update({
        id: w.bua.id,
        expectedVersion: 1,
        paymentTerms: 'On delivery',
      })
      await w
        .as(w.viewer.user)
        .projects.vendors.certificateLink({ registrationId: w.coren.id, disposition: 'inline' })
      await expect(
        w.client.projects.vendors.update({ id: w.bua.id, expectedVersion: 1, name: 'BUA Ltd' }),
      ).rejects.toMatchObject({ data: { reason: 'stale', changedByName: 'Olumide Bankole' } })
    }))

  it('names who saved the vendor since it was loaded', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      await w.as(w.org.owner).projects.vendors.update({
        id: w.bua.id,
        expectedVersion: 1,
        phone: '0803 123 4567',
      })
      await expect(
        w.client.projects.vendors.update({ id: w.bua.id, expectedVersion: 1, name: 'BUA Ltd' }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        message:
          'Olumide Bankole changed this vendor a moment ago. Check the latest, then save again.',
        data: { reason: 'stale', changedByName: 'Olumide Bankole' },
      })
    }))

  it('refuses edits to an archived vendor, and a name another vendor holds', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      const other = await createVendor(tx, w.org, { name: 'Lekki Building Supplies' })
      await expect(
        w.client.projects.vendors.update({
          id: other.id,
          expectedVersion: 1,
          name: 'BUA DISTRIBUTORS LTD',
        }),
      ).rejects.toMatchObject({ data: { reason: 'name_taken' } })
      const archived = await w.client.projects.vendors.archive({ id: other.id })
      await expect(
        w.client.projects.vendors.update({
          id: other.id,
          expectedVersion: archived.version,
          phone: '0803 000 0000',
        }),
      ).rejects.toMatchObject({
        message: 'Lekki Building Supplies is archived. Restore it to make changes.',
        data: { reason: 'vendor_archived' },
      })
    }))

  it('refuses an edit by a member limited to companies or projects (decision B)', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      for (const who of [w.halima, w.funmi]) {
        await expect(
          w.as(who.user).projects.vendors.update({ id: w.bua.id, expectedVersion: 1, phone: '' }),
        ).rejects.toMatchObject({ code: 'FORBIDDEN', data: { reason: 'all_entities_required' } })
      }
      // …while adding one is open to them.
      await expect(w.as(w.halima.user).projects.vendors.create(steel)).resolves.toMatchObject({
        can: { edit: false, archive: false },
      })
    }))
})

describe('archiving vendors', () => {
  it('archives and restores, twice each answering as it is (Undo)', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      const archived = await w.client.projects.vendors.archive({ id: w.bua.id })
      expect(archived.archivedAt).not.toBeNull()
      expect(await w.client.projects.vendors.archive({ id: w.bua.id })).toEqual(archived)
      expect((await w.client.projects.vendors.list({})).total).toBe(0)
      expect((await w.client.projects.vendors.list({ archived: true })).total).toBe(1)
      const [profile] = await tx
        .select()
        .from(vendorProfiles)
        .where(eq(vendorProfiles.contactId, w.bua.id))
      // The vendor role is archived, not the contact (decision 0036).
      expect(profile?.archivedAt).not.toBeNull()
      const [contact] = await tx.select().from(contacts).where(eq(contacts.id, w.bua.id))
      expect(contact?.archivedAt).toBeNull()
      const restored = await w.client.projects.vendors.restore({ id: w.bua.id })
      expect(restored).toMatchObject({ archivedAt: null, version: 3 })
    }))

  it('refuses a restore while another live vendor took the name', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      await w.client.projects.vendors.archive({ id: w.bua.id })
      await w.client.projects.vendors.create({ ...steel, name: 'BUA Distributors Ltd' })
      await expect(w.client.projects.vendors.restore({ id: w.bua.id })).rejects.toMatchObject({
        data: { reason: 'name_taken' },
      })
    }))
})

describe('registrations', () => {
  it('adds a registration with the caller’s certificate, attached and audited', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      const file = await certificateUpload(tx, w.org, w.kunle.user, w.storage)
      const v = await w.client.projects.vendors.addRegistration({
        vendorId: w.bua.id,
        body: 'other',
        bodyOther: 'NIOB',
        number: 'NIOB/2026/118',
        expiresOn: '2027-03-31',
        certificateFileId: file.id,
      })
      expect(v.registrations).toHaveLength(2)
      expect(v.registrations.find((r) => r.body === 'other')).toMatchObject({
        bodyOther: 'NIOB',
        current: true,
        certificateFileId: file.id,
        addedBy: { name: 'Kunle Ojo' },
        removed: null,
      })
      const [kept] = await tx.select().from(files).where(eq(files.id, file.id))
      expect(kept?.attachedAt).not.toBeNull()
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.targetId, w.bua.id),
            eq(auditEvents.action, 'projects.vendor.registration_changed'),
          ),
        )
      expect(event?.metadata).toMatchObject({
        change: 'added',
        body: 'NIOB',
        number: 'NIOB/2026/118',
      })
    }))

  it('takes only the caller’s own, finished vendor certificate upload', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      const theirs = await certificateUpload(tx, w.org, w.org.owner, w.storage)
      const titleDoc = await createReadyFile(tx, w.org, { uploadedBy: w.kunle.user })
      for (const fileId of [theirs.id, titleDoc.id]) {
        await expect(
          w.client.projects.vendors.addRegistration({
            vendorId: w.bua.id,
            body: 'coren',
            number: 'R.99999',
            expiresOn: '2027-03-31',
            certificateFileId: fileId,
          }),
        ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'file_unavailable' } })
      }
    }))

  it('keeps renewals as new rows: the latest expiry per body is current', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      await createRegistration(tx, w.org, w.bua, { number: 'R.12345', expiresOn: '2026-10-01' })
      const ctx = await w.ctxOf(w.kunle.user)
      const detail = await vendorDetail(tx, ctx, w.bua.id, TODAY)
      expect(detail.registration).toMatchObject({ expiresOn: '2027-06-30', state: 'valid' })
      expect(detail.registrations.map((r) => [r.expiresOn, r.current, r.state])).toEqual([
        ['2027-06-30', true, 'valid'],
        ['2026-10-01', false, 'expired'],
      ])
    }))

  it('removes a wrong registration with a reason, once', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      const v = await w.client.projects.vendors.removeRegistration({
        id: w.coren.id,
        reason: 'Wrong certificate uploaded',
      })
      expect(v.registration).toBeNull()
      expect(v.registrations[0]).toMatchObject({
        current: false,
        removed: { reason: 'Wrong certificate uploaded', byName: 'Kunle Ojo' },
      })
      await expect(
        w.client.projects.vendors.removeRegistration({ id: w.coren.id, reason: 'Again' }),
      ).rejects.toMatchObject({ data: { reason: 'already_removed' } })
    }))

  it('shows the registration that matters most and filters by expiring and expired', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      const bayo = await createVendor(tx, w.org, { name: 'Bayo Finishes Ltd' })
      await createRegistration(tx, w.org, bayo, { body: 'corbon', expiresOn: '2026-12-12' })
      await createRegistration(tx, w.org, bayo, { body: 'arcon', expiresOn: '2028-01-01' })
      const ikeja = await createVendor(tx, w.org, { name: 'Ikeja Piling Services' })
      await createRegistration(tx, w.org, ikeja, { expiresOn: '2026-10-03' })
      const ctx = await w.ctxOf(w.kunle.user)
      const list = (registration?: 'expiring' | 'expired') =>
        listVendors(ctx, listVendorsInput.parse({ registration }), TODAY)
      const all = await list()
      expect(all.items.map((v) => [v.name, v.registration?.state ?? null])).toEqual([
        ['Bayo Finishes Ltd', 'expiring'],
        ['BUA Distributors Ltd', 'valid'],
        ['Ikeja Piling Services', 'expired'],
      ])
      expect((await list('expiring')).items.map((v) => v.name)).toEqual(['Bayo Finishes Ltd'])
      expect((await list('expired')).items.map((v) => v.name)).toEqual(['Ikeja Piling Services'])
      // A renewal makes the expired one past: no longer in Expired.
      await createRegistration(tx, w.org, ikeja, { expiresOn: '2027-10-03' })
      expect((await list('expired')).total).toBe(0)
    }))

  it('signs a 5-minute certificate link and audits it on the vendor', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      const link = await w
        .as(w.viewer.user)
        .projects.vendors.certificateLink({ registrationId: w.coren.id, disposition: 'inline' })
      expect(link.url).toContain(w.coren.certificateFileId)
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.targetId, w.bua.id),
            eq(auditEvents.action, 'projects.file.link_issued'),
          ),
        )
      expect(event?.metadata).toMatchObject({
        purpose: 'vendor_certificate',
        disposition: 'inline',
      })
    }))
})

describe('vendor quotes and options', () => {
  it('adds a quote from a vendor, named as the supplier', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      const rate = await w.client.projects.rates.add({
        materialId: w.cement.id,
        rate: '9800',
        rateOn: '2026-11-30',
        supplierName: 'Typed Name',
        vendorId: w.bua.id,
      })
      expect(rate).toMatchObject({
        source: 'quote',
        supplierName: 'BUA Distributors Ltd',
        vendor: { id: w.bua.id, name: 'BUA Distributors Ltd' },
      })
      const ctx = await w.ctxOf(w.kunle.user)
      const options = await vendorOptions(ctx, {
        page: 1,
        pageSize: 25,
        materialIds: [w.cement.id],
      })
      expect(options.items[0]).toMatchObject({
        name: 'BUA Distributors Ltd',
        latest: [{ materialId: w.cement.id, rate: '9800.00', rateOn: '2026-11-30' }],
      })
    }))

  it('refuses an archived vendor, another organization’s, and any vendor without procurement', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      const quote = (vendorId: string) =>
        w.client.projects.rates.add({
          materialId: w.cement.id,
          rate: '9800',
          rateOn: '2026-11-30',
          vendorId,
        })
      const archived = await createVendor(tx, w.org, { name: 'Gone Ltd', archived: true })
      await expect(quote(archived.id)).rejects.toMatchObject({
        data: { reason: 'vendor_archived' },
      })
      const other = await createOrganization(tx, { name: 'Other Developer Ltd' })
      await expect(quote((await createVendor(tx, other)).id)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await setStage(tx, 'projects.procurement', 'off')
      await expect(quote(w.bua.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      // A typed supplier still works without it.
      const typed = await w.client.projects.rates.add({
        materialId: w.cement.id,
        rate: '9800',
        rateOn: '2026-11-30',
        supplierName: 'Okafor Cement Depot',
      })
      expect(typed).toMatchObject({ supplierName: 'Okafor Cement Depot', vendor: null })
    }))

  it('counts scorecards and open POs as nothing yet, for every viewer', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      const aisha = await createMember(tx, w.org, { role: 'finance', name: 'Aisha Bello 2' })
      for (const user of [w.kunle.user, w.halima.user, aisha.user]) {
        const [row] = (await w.as(user).projects.vendors.list({})).items
        expect(row).toMatchObject({
          scorecard: { basedOn: 0, onTimePercent: null, acceptedPercent: null },
          openPos: { count: 0, total: '0.00' },
        })
      }
    }))
})
