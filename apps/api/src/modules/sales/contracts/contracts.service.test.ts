import { addDays } from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, files, salesContractVersions } from '@/db/schema'
import { signDownload } from '@/modules/files/files.records'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import {
  createCustomRole,
  createMember,
  createOrganization,
  createProject,
  createReadyFile,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { contractsWorld } from './contracts.test-world'

const NOT_FOUND = { code: 'NOT_FOUND' }

describe('signed contracts: upload', () => {
  it('keeps each upload as the next version, the newest current', () =>
    withRollback(async (tx) => {
      const w = await contractsWorld(tx)
      const v1 = await w.add({ signedOn: TODAY, note: 'Signed at the lawyer’s office' })
      expect(v1).toMatchObject({ versionNo: 1, current: true, signedOn: TODAY, removed: null })
      expect(v1).toMatchObject({
        uploadedByName: 'Grace Umeh',
        note: 'Signed at the lawyer’s office',
      })
      const v2 = await w.add()
      expect(v2).toMatchObject({ versionNo: 2, current: true, signedOn: null })
      const list = await w.contracts().list({ subscriptionId: w.sub })
      expect(list.map((v) => [v.versionNo, v.current])).toEqual([
        [2, true],
        [1, false],
      ])
      const [file] = await tx
        .select()
        .from(files)
        .where(eq(files.id, (await rows(w))[1]?.fileId ?? ''))
      expect(file?.attachedAt).not.toBeNull()
      expect(file?.objectKey).toMatch(/^kept\//)
    }))

  it('shows the current version on the sale, and what Grace may do', () =>
    withRollback(async (tx) => {
      const w = await contractsWorld(tx)
      const before = await w.client(w.grace.user).client.sales.subscriptions.get({ id: w.sub })
      expect(before).toMatchObject({
        contract: { current: null, versions: 0 },
        contractOnFile: null,
      })
      expect(before.can).toMatchObject({
        uploadContract: true,
        seeContract: true,
        removeContract: false,
        seeRemovedContracts: false,
      })
      await w.add()
      const v2 = await w.add()
      const after = await w.client(w.grace.user).client.sales.subscriptions.get({ id: w.sub })
      expect(after.contract).toEqual({
        current: {
          id: v2.id,
          versionNo: 2,
          signedOn: null,
          uploadedAt: v2.uploadedAt,
          uploadedByName: 'Grace Umeh',
          sizeBytes: v2.sizeBytes,
        },
        versions: 2,
      })
      expect(after.contractOnFile).toBe(2)
      const owner = await w.client(w.org.owner).client.sales.subscriptions.get({ id: w.sub })
      expect(owner.can.removeContract).toBe(true)
    }))

  it("refuses a colleague's upload, a used file, another purpose and another organization's file", () =>
    withRollback(async (tx) => {
      const w = await contractsWorld(tx)
      const used = await w.upload()
      await w.contracts().add({ subscriptionId: w.sub, fileId: used })
      const other = await createOrganization(tx)
      const candidates = [
        await w.upload(w.org.owner),
        used,
        (
          await createReadyFile(tx, w.org, {
            uploadedBy: w.grace.user,
            storage: w.storage,
            purpose: 'kyc_document',
            pdf: true,
          })
        ).id,
        (
          await createReadyFile(tx, other, {
            uploadedBy: other.owner,
            storage: w.storage,
            purpose: 'sales_contract',
          })
        ).id,
      ]
      for (const fileId of candidates) {
        await expect(w.contracts().add({ subscriptionId: w.sub, fileId })).rejects.toMatchObject({
          code: 'BAD_REQUEST',
          data: { reason: 'file_unavailable' },
        })
      }
      expect(await rows(w)).toHaveLength(1)
    }))

  it('refuses a signed date after today or before the sale', () =>
    withRollback(async (tx) => {
      const w = await contractsWorld(tx)
      await expect(w.add({ signedOn: addDays(TODAY, 1) })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'signed_on_future' },
      })
      await expect(w.add({ signedOn: addDays(TODAY, -400) })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'signed_on_before_sale' },
      })
      expect(await rows(w)).toHaveLength(0)
    }))

  it('refuses a new version once the sale has ended, and still shows the old ones', () =>
    withRollback(async (tx) => {
      const w = await contractsWorld(tx)
      await w.add()
      await w.lapse()
      await expect(w.add()).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'sale_ended' },
        message: "This sale has ended, so its contract can't change.",
      })
      expect(await w.contracts().list({ subscriptionId: w.sub })).toHaveLength(1)
      const detail = await w.client(w.grace.user).client.sales.subscriptions.get({ id: w.sub })
      expect(detail.can.uploadContract).toBe(false)
    }))

  it('refuses a 21st version, removed ones counting', () =>
    withRollback(async (tx) => {
      const w = await contractsWorld(tx)
      for (let i = 0; i < 20; i += 1) await w.add()
      await expect(w.add()).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'too_many_versions' },
      })
      const detail = await w.client(w.grace.user).client.sales.subscriptions.get({ id: w.sub })
      expect(detail.can.uploadContract).toBe(false)
    }))

  it('audits the upload with its version only: no file name, note or buyer', () =>
    withRollback(async (tx) => {
      const w = await contractsWorld(tx)
      const v = await w.add({ note: 'Adaeze Okonkwo, 12 Bode Thomas' })
      await w.contracts().link({ id: v.id })
      const events = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            inArray(auditEvents.action, ['sales.document.uploaded', 'sales.contract.link_issued']),
          ),
        )
      expect(events.map((e) => [e.action, e.targetId])).toEqual([
        ['sales.document.uploaded', w.sub],
        ['sales.contract.link_issued', w.sub],
      ])
      expect(events[0]?.metadata).toMatchObject({ kind: 'sales_contract', versionNo: 1 })
      expect(events[1]?.metadata).toEqual({
        entityId: w.victoria.id,
        projectId: w.vg.id,
        versionNo: 1,
      })
      expect(JSON.stringify(events)).not.toMatch(/Adaeze|Okonkwo|Bode|\.pdf/)
    }))
})

describe('signed contracts: who sees them', () => {
  it('links as a download only, named by the sale and version', () =>
    withRollback(async (tx) => {
      const w = await contractsWorld(tx)
      const v = await w.add()
      const link = await w.contracts().link({ id: v.id })
      expect(link.fileName).toMatch(/^SUB-\d{4} · Signed contract v1\.pdf$/)
      const disposition = new URL(link.url).searchParams.get('response-content-disposition')
      expect(disposition).toMatch(/^attachment; /)
      expect(disposition).not.toMatch(/Adaeze/)
      const [row] = await rows(w)
      await expect(
        signDownload({ db: tx, organizationId: w.org.id, storage: w.storage }, row?.fileId ?? '', {
          purpose: 'sales_contract',
          disposition: 'inline',
          filename: 'x',
        }),
      ).rejects.toThrow(/attachments only/)
    }))

  it('hides them from Facility (no Compliance view), showing only the version on file', () =>
    withRollback(async (tx) => {
      const w = await contractsWorld(tx)
      const v = await w.add()
      const facility = w.contracts(w.facility.user)
      await expect(facility.list({ subscriptionId: w.sub })).rejects.toMatchObject(NOT_FOUND)
      await expect(facility.link({ id: v.id })).rejects.toMatchObject(NOT_FOUND)
      const detail = await w.client(w.facility.user).client.sales.subscriptions.get({ id: w.sub })
      expect(detail).toMatchObject({ contract: null, contractOnFile: 1 })
      expect(detail.can).toMatchObject({
        uploadContract: false,
        seeContract: false,
        removeContract: false,
        seeRemovedContracts: false,
      })
    }))

  it('still lets the owner see removed versions once every version is removed', () =>
    withRollback(async (tx) => {
      const w = await contractsWorld(tx)
      const v = await w.add()
      await w.contracts(w.org.owner).remove({ id: v.id, reason: 'Wrong buyer' })
      const owner = await w.client(w.org.owner).client.sales.subscriptions.get({ id: w.sub })
      expect(owner.contract).toEqual({ current: null, versions: 0 })
      expect(owner.can).toMatchObject({ removeContract: false, seeRemovedContracts: true })
      const listed = await w.contracts(w.org.owner).list({ subscriptionId: w.sub })
      expect(listed.map((c) => c.removed?.reason)).toEqual(['Wrong buyer'])
      const grace = await w.client(w.grace.user).client.sales.subscriptions.get({ id: w.sub })
      expect(grace.can.seeRemovedContracts).toBe(false)
    }))

  it('answers not found everywhere to a member limited to another company', () =>
    withRollback(async (tx) => {
      const w = await contractsWorld(tx)
      const v = await w.add()
      const funmi = w.contracts(w.funmi.user)
      const fileId = await w.upload(w.funmi.user)
      const calls: [string, () => Promise<unknown>][] = [
        ['list', () => funmi.list({ subscriptionId: w.sub })],
        ['add', () => funmi.add({ subscriptionId: w.sub, fileId })],
        ['link', () => funmi.link({ id: v.id })],
        ['remove', () => funmi.remove({ id: v.id, reason: 'Wrong buyer' })],
      ]
      for (const [name, call] of calls) await expect(call(), name).rejects.toMatchObject(NOT_FOUND)
      expect(await rows(w)).toHaveLength(1)
    }))
})

describe('signed contracts: removing a wrong upload', () => {
  it('hides it from Sales, shows it marked to the Owner, and keeps the row and file', () =>
    withRollback(async (tx) => {
      const w = await contractsWorld(tx)
      const v1 = await w.add()
      const v2 = await w.add()
      const removed = await w.contracts(w.org.owner).remove({ id: v2.id, reason: 'Wrong buyer' })
      expect(removed).toMatchObject({ versionNo: 2, current: false })
      expect(removed.removed).toMatchObject({ reason: 'Wrong buyer' })
      const sales = await w.contracts().list({ subscriptionId: w.sub })
      expect(sales.map((v) => [v.versionNo, v.current])).toEqual([[1, true]])
      const owner = await w.contracts(w.org.owner).list({ subscriptionId: w.sub })
      expect(owner.map((v) => [v.versionNo, v.removed !== null])).toEqual([
        [2, true],
        [1, false],
      ])
      await expect(w.contracts().link({ id: v2.id })).rejects.toMatchObject(NOT_FOUND)
      await expect(w.contracts(w.org.owner).link({ id: v2.id })).resolves.toBeTruthy()
      const detail = await w.client(w.grace.user).client.sales.subscriptions.get({ id: w.sub })
      expect(detail).toMatchObject({
        contract: { current: { id: v1.id }, versions: 1 },
        contractOnFile: 1,
      })
      expect(await rows(w)).toHaveLength(2)
    }))

  it('refuses Sales, and a second removal', () =>
    withRollback(async (tx) => {
      const w = await contractsWorld(tx)
      const v = await w.add()
      await expect(w.contracts().remove({ id: v.id, reason: 'Wrong buyer' })).rejects.toMatchObject(
        {
          code: 'FORBIDDEN',
        },
      )
      await w.contracts(w.org.owner).remove({ id: v.id, reason: 'Wrong buyer' })
      await expect(
        w.contracts(w.org.owner).remove({ id: v.id, reason: 'Wrong buyer' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'already_removed' } })
    }))

  it('audits the removal with its reason and version', () =>
    withRollback(async (tx) => {
      const w = await contractsWorld(tx)
      const v = await w.add()
      await w.contracts(w.org.owner).remove({ id: v.id, reason: 'Filed against the wrong buyer' })
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.contract.removed'),
          ),
        )
      expect(event).toMatchObject({ targetId: w.sub })
      expect(event?.metadata).toMatchObject({
        versionNo: 1,
        reason: 'Filed against the wrong buyer',
      })
    }))
})

describe('signed contracts: isolation', () => {
  it("answers not found for another organization's sale and versions, writing nothing", () =>
    withRollback(async (tx) => {
      const w = await contractsWorld(tx)
      const v = await w.add()
      const other = await createOrganization(tx)
      const theirs = clientAs(tx, other.owner, { storage: w.storage }).client.sales.contracts
      const fileId = (
        await createReadyFile(tx, other, {
          uploadedBy: other.owner,
          storage: w.storage,
          purpose: 'sales_contract',
        })
      ).id
      const calls: [string, () => Promise<unknown>][] = [
        ['list', () => theirs.list({ subscriptionId: w.sub })],
        ['add', () => theirs.add({ subscriptionId: w.sub, fileId })],
        ['link', () => theirs.link({ id: v.id })],
        ['remove', () => theirs.remove({ id: v.id, reason: 'Not ours' })],
      ]
      for (const [name, call] of calls) await expect(call(), name).rejects.toMatchObject(NOT_FOUND)
      expect(await rows(w)).toHaveLength(1)
    }))
})

describe('signed contracts: review fixes', () => {
  it('refuses before the bucket copy, so a refused upload leaves nothing under kept/', () =>
    withRollback(async (tx) => {
      const w = await contractsWorld(tx)
      const kept = () => w.storage.keysUnder(`kept/org/${w.org.id}/`)
      const before = kept()
      const fileId = await w.upload()
      await expect(
        w.contracts().add({ subscriptionId: w.sub, fileId, signedOn: addDays(TODAY, -400) }),
      ).rejects.toMatchObject({ data: { reason: 'signed_on_before_sale' } })
      await w.lapse()
      await expect(w.contracts().add({ subscriptionId: w.sub, fileId })).rejects.toMatchObject({
        data: { reason: 'sale_ended' },
      })
      expect(kept()).toEqual(before)
      const [file] = await tx.select().from(files).where(eq(files.id, fileId))
      expect(file).toMatchObject({ attachedAt: null })
      expect(file?.objectKey).toMatch(/^incoming\//)
    }))

  it('refuses a 21st version before the copy too', () =>
    withRollback(async (tx) => {
      const w = await contractsWorld(tx)
      for (let i = 0; i < 20; i += 1) await w.add()
      const before = w.storage.keysUnder(`kept/org/${w.org.id}/`)
      await expect(w.add()).rejects.toMatchObject({ data: { reason: 'too_many_versions' } })
      expect(w.storage.keysUnder(`kept/org/${w.org.id}/`)).toEqual(before)
    }))

  it("stores the file as 'Signed contract vN.pdf', never the uploader's name for it", () =>
    withRollback(async (tx) => {
      const w = await contractsWorld(tx)
      await w.add()
      await w.add()
      const names = await tx
        .select({ name: files.originalName })
        .from(salesContractVersions)
        .innerJoin(files, eq(files.id, salesContractVersions.fileId))
        .where(eq(salesContractVersions.subscriptionId, w.sub))
        .orderBy(salesContractVersions.versionNo)
      expect(names.map((n) => n.name)).toEqual(['Signed contract v1.pdf', 'Signed contract v2.pdf'])
    }))

  it('answers not found to a member limited to another project of the same company', () =>
    withRollback(async (tx) => {
      const w = await contractsWorld(tx)
      const v = await w.add()
      const other = await createProject(tx, w.org, { entityId: w.victoria.id, name: 'VG Phase 3' })
      const ade = await createMember(tx, w.org, { role: 'sales', projectIds: [other.id] })
      const c = w.contracts(ade.user)
      const fileId = await w.upload(ade.user)
      await expect(c.list({ subscriptionId: w.sub })).rejects.toMatchObject(NOT_FOUND)
      await expect(c.add({ subscriptionId: w.sub, fileId })).rejects.toMatchObject(NOT_FOUND)
      await expect(c.link({ id: v.id })).rejects.toMatchObject(NOT_FOUND)
    }))

  it('answers not found to Sales delete without Compliance view, on remove and a removed version', () =>
    withRollback(async (tx) => {
      const w = await contractsWorld(tx)
      const v = await w.add()
      const role = await createCustomRole(tx, w.org, {
        name: 'Sales manager',
        permissions: { sales: ['view', 'create', 'edit', 'delete'] },
      })
      const manager = await createMember(tx, w.org, { role: 'viewer', roleId: role.id })
      const c = w.contracts(manager.user)
      await expect(c.remove({ id: v.id, reason: 'Wrong buyer' })).rejects.toMatchObject(NOT_FOUND)
      await w.contracts(w.org.owner).remove({ id: v.id, reason: 'Wrong buyer' })
      await expect(c.link({ id: v.id })).rejects.toMatchObject(NOT_FOUND)
      await expect(c.list({ subscriptionId: w.sub })).rejects.toMatchObject(NOT_FOUND)
    }))
})

async function rows(w: Awaited<ReturnType<typeof contractsWorld>>) {
  return w.tx
    .select()
    .from(salesContractVersions)
    .where(eq(salesContractVersions.subscriptionId, w.sub))
    .orderBy(salesContractVersions.versionNo)
}
