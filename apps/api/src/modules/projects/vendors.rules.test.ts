import type { CreateVendorInput } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { auditEvents, contacts, files, vendorProfiles, vendorRegistrations } from '@/db/schema'
import { incomingKey, keptKey } from '@/storage'
import { withRollback } from '@/test/db'
import {
  createOrganization,
  createReadyFile,
  createRegistration,
  createVendor,
  setStage,
} from '@/test/factories'
import { certificateUpload, vendorCalls, vendorsWorld } from './vendors.test-world'

// Gaps around the vendors procedures: the feature gates on every call, the certificate upload
// rules, archived vendors, no-op saves and what each write leaves in the audit trail. Dates are
// fixed in the data, never read from the clock.

const steel: CreateVendorInput = {
  kind: 'company',
  name: 'African Steel Mills',
  roles: ['vendor'],
  trades: ['steel'],
}

const eventsOn = (tx: DbOrTx, vendorId: string, action: string) =>
  tx
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.targetId, vendorId), eq(auditEvents.action, action)))

describe('vendors availability', () => {
  it.each(['projects.procurement', 'projects.costs'])(
    'answers NOT_FOUND on every vendor call while %s is off',
    (feature) =>
      withRollback(async (tx) => {
        const w = await vendorsWorld(tx)
        const file = await certificateUpload(tx, w.org, w.kunle.user, w.storage)
        const calls = vendorCalls({
          vendor: w.bua.id,
          registration: w.coren.id,
          material: w.cement.id,
          file: file.id,
        })
        await setStage(tx, feature, 'off')
        for (const [name, call] of calls) {
          await expect(call(w.client), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
        }
        await expect(w.client.projects.vendors.list({})).rejects.toMatchObject({
          code: 'NOT_FOUND',
        })
        await expect(w.client.projects.vendors.options({})).rejects.toMatchObject({
          code: 'NOT_FOUND',
        })
        await expect(w.client.projects.vendors.create(steel)).rejects.toMatchObject({
          code: 'NOT_FOUND',
        })
      }),
  )

  it('writes nothing while procurement is off', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      await setStage(tx, 'projects.procurement', 'off')
      await w.client.projects.vendors.archive({ id: w.bua.id }).catch(() => undefined)
      const [profile] = await tx
        .select()
        .from(vendorProfiles)
        .where(eq(vendorProfiles.contactId, w.bua.id))
      expect(profile).toMatchObject({ archivedAt: null, version: 1 })
    }))
})

describe('registration certificates', () => {
  const registration = (vendorId: string, certificateFileId: string) => ({
    vendorId,
    body: 'coren' as const,
    number: 'R.99999',
    expiresOn: '2027-03-31',
    certificateFileId,
  })

  it('needs the name of an Other body, answered as a bad request', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      const file = await certificateUpload(tx, w.org, w.kunle.user, w.storage)
      await expect(
        w.client.projects.vendors.addRegistration({
          ...registration(w.bua.id, file.id),
          body: 'other',
          bodyOther: '  ',
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      const [kept] = await tx.select().from(files).where(eq(files.id, file.id))
      expect(kept?.attachedAt).toBeNull()
    }))

  it.each([
    ['still uploading', 'uploading'],
    ['rejected', 'rejected'],
  ] as const)('refuses a certificate that is %s', (_label, status) =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      const [idRow] = (await tx.execute<{ id: string }>(sql`select uuidv7() as id`)).rows
      const [file] = await tx
        .insert(files)
        .values({
          id: idRow?.id,
          organizationId: w.org.id,
          purpose: 'vendor_certificate',
          status,
          objectKey: incomingKey(w.org.id, idRow?.id ?? ''),
          originalName: 'COREN certificate.pdf',
          declaredType: 'application/pdf',
          sizeBytes: 100,
          uploadedByUserId: w.kunle.user.id,
        })
        .returning({ id: files.id })
      if (!file) throw new Error('file insert failed')
      await expect(
        w.client.projects.vendors.addRegistration(registration(w.bua.id, file.id)),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'file_unavailable' } })
    }),
  )

  it('refuses another organization’s upload and one that does not exist', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      const other = await createOrganization(tx, { name: 'Other Developer Ltd' })
      const foreign = await createReadyFile(tx, other, {
        uploadedBy: other.owner,
        purpose: 'vendor_certificate',
      })
      for (const id of [foreign.id, '0198f7a0-0000-7000-8000-000000000000']) {
        await expect(
          w.client.projects.vendors.addRegistration(registration(w.bua.id, id)),
        ).rejects.toMatchObject({ data: { reason: 'file_unavailable' } })
      }
    }))

  it('refuses a certificate a registration already holds, even the caller’s own', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      const file = await certificateUpload(tx, w.org, w.kunle.user, w.storage)
      await w.client.projects.vendors.addRegistration(registration(w.bua.id, file.id))
      await expect(
        w.client.projects.vendors.addRegistration({
          ...registration(w.bua.id, file.id),
          number: 'R.11111',
        }),
      ).rejects.toMatchObject({ data: { reason: 'file_unavailable' } })
      const rows = await tx
        .select()
        .from(vendorRegistrations)
        .where(eq(vendorRegistrations.contactId, w.bua.id))
      expect(rows).toHaveLength(2)
    }))

  it('refuses a registration on an archived vendor and leaves the upload free', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      const gone = await createVendor(tx, w.org, { name: 'Gone Ltd', archived: true })
      const file = await certificateUpload(tx, w.org, w.kunle.user, w.storage)
      await expect(
        w.client.projects.vendors.addRegistration(registration(gone.id, file.id)),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        message: 'Gone Ltd is archived. Restore it to make changes.',
        data: { reason: 'vendor_archived' },
      })
      const [kept] = await tx.select().from(files).where(eq(files.id, file.id))
      expect(kept?.attachedAt).toBeNull()
      // Refused before the bucket copy: no kept/ object left behind with nothing pointing at it.
      expect(await w.storage.head(keptKey(w.org.id, file.id))).toBeNull()
    }))

  it('refuses to remove a registration of an archived vendor', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      await w.client.projects.vendors.archive({ id: w.bua.id })
      await expect(
        w.client.projects.vendors.removeRegistration({ id: w.coren.id, reason: 'Wrong one' }),
      ).rejects.toMatchObject({ data: { reason: 'vendor_archived' } })
    }))

  it('still opens the certificate of a removed registration, for the history', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      const removed = await createRegistration(tx, w.org, w.bua, {
        number: 'R.00001',
        removedReason: 'Wrong certificate',
      })
      const link = await w.client.projects.vendors.certificateLink({
        registrationId: removed.id,
        disposition: 'attachment',
      })
      expect(link.url).toContain(removed.certificateFileId)
    }))

  it('answers NOT_FOUND for a removal or link on an unknown registration', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      const nobody = '0198f7a0-0000-7000-8000-000000000000'
      await expect(
        w.client.projects.vendors.removeRegistration({ id: nobody, reason: 'Wrong one' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        w.client.projects.vendors.certificateLink({
          registrationId: nobody,
          disposition: 'inline',
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})

describe('vendor edits that change nothing, and the audit trail', () => {
  it('saves nothing and audits nothing when no field changed', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      const v = await w.client.projects.vendors.update({
        id: w.bua.id,
        expectedVersion: 1,
        name: 'BUA Distributors Ltd',
        trades: ['cement_blocks'],
      })
      expect(v.version).toBe(1)
      expect(await eventsOn(tx, w.bua.id, 'projects.vendor.updated')).toHaveLength(0)
    }))

  it('lets a vendor change only the case of its own name', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      const v = await w.client.projects.vendors.update({
        id: w.bua.id,
        expectedVersion: 1,
        name: 'Bua Distributors Ltd',
      })
      expect(v).toMatchObject({ name: 'Bua Distributors Ltd', version: 2 })
    }))

  it('reports a stale save before an archived one', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      await w.client.projects.vendors.archive({ id: w.bua.id })
      await expect(
        w.client.projects.vendors.update({
          id: w.bua.id,
          expectedVersion: 1,
          phone: '0803 111 2222',
        }),
      ).rejects.toMatchObject({ data: { reason: 'stale' } })
    }))

  it('refuses an RC number another vendor holds on edit, however typed', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      const other = await createVendor(tx, w.org, { name: 'Lekki Building Supplies' })
      await expect(
        w.client.projects.vendors.update({
          id: other.id,
          expectedVersion: 1,
          rcNumber: 'rc1234567',
        }),
      ).rejects.toMatchObject({
        data: { reason: 'rc_number_taken', vendor: { id: w.bua.id } },
      })
      // The vendor's own number, retyped, is not a clash.
      await expect(
        w.client.projects.vendors.update({
          id: w.bua.id,
          expectedVersion: 1,
          rcNumber: 'rc 1234567',
          phone: '0803 111 2222',
        }),
      ).resolves.toMatchObject({ rcNumber: 'RC 1234567', version: 2 })
    }))

  it('keeps an archived vendor’s RC number reserved, since the contact is still live', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      await w.client.projects.vendors.archive({ id: w.bua.id })
      await expect(
        w.client.projects.vendors.create({ ...steel, rcNumber: 'RC 1234567' }),
      ).rejects.toMatchObject({ data: { reason: 'rc_number_taken' } })
    }))

  it('audits one event per archive and restore, and none for a repeat', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      await w.client.projects.vendors.archive({ id: w.bua.id })
      await w.client.projects.vendors.archive({ id: w.bua.id })
      expect(await eventsOn(tx, w.bua.id, 'projects.vendor.archived')).toHaveLength(1)
      await w.client.projects.vendors.restore({ id: w.bua.id })
      await w.client.projects.vendors.restore({ id: w.bua.id })
      const restored = await eventsOn(tx, w.bua.id, 'projects.vendor.restored')
      expect(restored).toHaveLength(1)
      expect(restored[0]).toMatchObject({
        targetType: 'vendor',
        targetLabel: 'BUA Distributors Ltd',
      })
    }))

  it('restoring a live vendor changes nothing, version included', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      expect(await w.client.projects.vendors.restore({ id: w.bua.id })).toMatchObject({
        archivedAt: null,
        version: 1,
      })
    }))

  it('audits a registration removal with its reason and keeps the contact version', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      await w.client.projects.vendors.removeRegistration({
        id: w.coren.id,
        reason: 'Wrong certificate uploaded',
      })
      const [event] = await eventsOn(tx, w.bua.id, 'projects.vendor.registration_changed')
      expect(event?.metadata).toMatchObject({
        change: 'removed',
        body: 'COREN',
        number: 'R.12345',
        reason: 'Wrong certificate uploaded',
      })
      const [contact] = await tx.select().from(contacts).where(eq(contacts.id, w.bua.id))
      expect(contact?.version).toBe(1)
    }))

  it('names the vendor’s trades once each: a repeat is refused before anything is saved', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      await expect(
        w.client.projects.vendors.update({
          id: w.bua.id,
          expectedVersion: 1,
          trades: ['steel', 'steel'],
        }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }))
})

describe('vendor lists', () => {
  it('searches by name in any case and pages with the shared shape', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      await createVendor(tx, w.org, { name: 'Lekki Building Supplies' })
      await createVendor(tx, w.org, { name: 'Lekki Piling Ltd' })
      const found = await w.client.projects.vendors.list({ search: 'LEKKI', pageSize: 1 })
      expect(found).toMatchObject({ page: 1, pageSize: 1, total: 2 })
      expect(found.items).toHaveLength(1)
      const second = await w.client.projects.vendors.list({ search: 'lekki', pageSize: 1, page: 2 })
      expect(second.items).toHaveLength(1)
      expect(second.items[0]?.id).not.toBe(found.items[0]?.id)
    }))

  it('filters by role, so a contractor is not listed as a vendor', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      await createVendor(tx, w.org, { name: 'Ikeja Builders', roles: ['contractor'] })
      const contractors = await w.client.projects.vendors.list({ role: 'contractor' })
      expect(contractors.items.map((v) => v.name)).toEqual(['Ikeja Builders'])
      const vendors = await w.client.projects.vendors.list({ role: 'vendor' })
      expect(vendors.items.map((v) => v.name)).toEqual(['BUA Distributors Ltd'])
    }))

  it('keeps archived vendors out of the pickers', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      await createVendor(tx, w.org, { name: 'Gone Ltd', archived: true })
      const options = await w.client.projects.vendors.options({})
      expect(options.items.map((v) => v.name)).toEqual(['BUA Distributors Ltd'])
    }))

  it('answers NOT_FOUND for the id of a contact that has no vendor profile', () =>
    withRollback(async (tx) => {
      const w = await vendorsWorld(tx)
      const [plain] = await tx
        .insert(contacts)
        .values({
          organizationId: w.org.id,
          kind: 'company',
          name: 'No Profile Ltd',
          roles: ['vendor'],
          createdByUserId: w.org.owner.id,
        })
        .returning({ id: contacts.id })
      await expect(w.client.projects.vendors.get({ id: plain?.id ?? '' })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))
})
