import {
  auditFilters,
  createBuyerInput,
  lagosTodayIso,
  listAuditInput,
  saveKycInput,
  updateVendorInput,
  verifyKycInput,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { auditEvents, buyerKyc, organizationDataKeys } from '@/db/schema'
import { recordAudit } from '@/modules/audit/audit.service'
import { exportAudit, listAudit, listAuditPeople } from '@/modules/audit/audit-read.service'
import { updateVendor } from '@/modules/projects/vendors.service'
import { keyring } from '@/pii/keyring'
import { rotateDataKey } from '@/pii/rotation'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createBuyer,
  createCustomRole,
  createKyc,
  createKycFile,
  createMember,
  createVendor,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { createBuyer as addBuyer } from './buyers.service'
import { type BuyersWorld, buyersWorld, completeKyc, kycUpload } from './buyers.test-world'
import { idNumberTaken, saveKyc, verifyKyc } from './kyc.service'

// Sales slice 2 PR 1 review fixes: one test (or more) per finding.

const VERIFY = (contactId: string, expectedVersion: number) =>
  verifyKycInput.parse({ contactId, expectedVersion })

async function member(tx: DbOrTx, w: BuyersWorld, name: string, permissions: object) {
  const role = await createCustomRole(tx, w.org, { name, permissions })
  return createMember(tx, w.org, { role: 'viewer', roleId: role.id, name })
}

describe('1. maker-checker remembers every saver since the last review', () => {
  it('starts a new round after a review: the next saver alone is the maker', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org)
      await createKyc(tx, w.org, chidi, { savedBy: w.grace.user, status: 'verified' })
      const edited = await saveKyc(
        await w.ctx(w.ngozi.user),
        saveKycInput.parse({ contactId: chidi.id, expectedVersion: 1, occupation: 'Banker' }),
      )
      const [k] = await tx.select().from(buyerKyc).where(eq(buyerKyc.contactId, chidi.id))
      expect(k?.makerUserIds).toEqual([w.ngozi.user.id])
      await expect(
        verifyKyc(await w.ctx(w.ngozi.user), VERIFY(chidi.id, edited.version)),
      ).rejects.toMatchObject({
        data: { reason: 'verifier_is_maker' },
      })
      await expect(
        verifyKyc(await w.ctx(w.grace.user), VERIFY(chidi.id, edited.version)),
      ).resolves.toMatchObject({
        status: 'verified',
      })
    }))
})

describe('2. the duplicate check tells nothing about contacts the caller cannot open', () => {
  it('hides the name and id of a match the caller cannot open', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      await createVendor(tx, w.org, { phone: '0803 000 4101' })
      const agent = await member(tx, w, 'Sales only', { sales: ['view', 'create', 'edit'] })
      const { matches } = await clientAs(tx, agent.user).client.sales.contacts.match({
        phone: '+2348030004101',
      })
      expect(matches).toEqual([
        expect.objectContaining({ id: null, name: null, canOpen: false, matchedOn: ['phone'] }),
      ])
    }))

  it('refuses Use existing on a contact the caller cannot open', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const bua = await createVendor(tx, w.org, { phone: '0803 000 4101' })
      const agent = await member(tx, w, 'Sales only', { sales: ['view', 'create', 'edit'] })
      await expect(
        addBuyer(
          await w.ctx(agent.user),
          createBuyerInput.parse({ contactId: bua.id, country: 'NG' }),
        ),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('caps adding and editing buyers at 60 a minute per person, together', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const { client } = clientAs(tx, w.grace.user, { rateLimit: true })
      const missing = '01936f1e-8b2a-7c3d-9e4f-5a6b7c8d9e0f'
      for (let i = 0; i < 60; i++) {
        await expect(
          client.sales.buyers.update({ id: missing, expectedVersion: 1 }),
        ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      await expect(client.sales.buyers.create({ contactId: missing })).rejects.toMatchObject({
        code: 'TOO_MANY_REQUESTS',
      })
    }))
})

describe('3. a vendor edit on a contact who is also a buyer', () => {
  async function vendorBuyer(tx: DbOrTx, w: BuyersWorld) {
    const bua = await createVendor(tx, w.org, { phone: '0803 000 4101' })
    await addBuyer(
      await w.ctx(w.org.owner),
      createBuyerInput.parse({ contactId: bua.id, country: 'NG' }),
    )
    return bua
  }
  const edit = (id: string, change: object) =>
    updateVendorInput.parse({ id, expectedVersion: 2, ...change })

  it('keeps a phone and the kind', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const bua = await vendorBuyer(tx, w)
      const owner = await w.ctx(w.org.owner)
      await expect(updateVendor(owner, edit(bua.id, { phone: '' }))).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'phone_invalid' },
      })
      await expect(updateVendor(owner, edit(bua.id, { kind: 'individual' }))).rejects.toMatchObject(
        {
          data: { reason: 'shared_fields_locked' },
        },
      )
    }))

  it("runs the buyers' duplicate check on a new phone or email", () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const bua = await vendorBuyer(tx, w)
      await createBuyer(tx, w.org, { email: 'chidi.eze@gmail.com' })
      const owner = await w.ctx(w.org.owner)
      await expect(
        updateVendor(owner, edit(bua.id, { phone: '+447911123456' })),
      ).rejects.toMatchObject({ data: { reason: 'possible_duplicate' } })
      await expect(
        updateVendor(owner, edit(bua.id, { email: 'Chidi.Eze@gmail.com' })),
      ).rejects.toMatchObject({ data: { reason: 'possible_duplicate' } })
      await expect(
        updateVendor(owner, edit(bua.id, { phone: '0803 000 4102' })),
      ).resolves.toMatchObject({
        phone: '0803 000 4102',
      })
    }))
})

describe('4. the audit log hides buyer and KYC events from people who cannot see them', () => {
  async function events(tx: DbOrTx, w: BuyersWorld) {
    const chidi = await createBuyer(tx, w.org)
    for (const action of [
      'sales.buyer.created',
      'sales.kyc.saved',
      'sales.file.link_issued',
    ] as const) {
      await recordAudit(tx, {
        organizationId: w.org.id,
        action,
        actor: { userId: w.grace.user.id, name: 'Grace Umeh' },
        target: { type: 'buyer', id: chidi.id, label: 'Chidi Eze' },
      })
    }
  }
  const today = lagosTodayIso()
  const seen = async (tx: DbOrTx, w: BuyersWorld, permissions: object, name: string) => {
    const m = await member(tx, w, name, { settings: ['view'], ...permissions })
    const ctx = await contextFor(tx, m.user, w.org)
    const rows = await listAudit(ctx, listAuditInput.parse({ from: today, to: today }))
    const kycSearch = await listAudit(
      ctx,
      listAuditInput.parse({ from: today, to: today, q: 'KYC' }),
    )
    const csv = await (
      await exportAudit(ctx, auditFilters.parse({ from: today, to: today }))
    ).text()
    const people = await listAuditPeople(ctx, { from: today, to: today, page: 1, pageSize: 50 })
    return {
      // The export audits itself: only the buyer and KYC rows matter here.
      what: rows.items
        .map((r) => r.what)
        .filter((x) => !x.startsWith('Exported'))
        .sort(),
      kycSearch: kycSearch.total,
      csvMentionsKyc: csv.includes('KYC'),
      graceListed: people.items.some((p) => p.name === 'Grace Umeh'),
    }
  }

  it('shows neither without Sales view, buyers only without Compliance view, and both with both', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      await events(tx, w)
      expect(await seen(tx, w, { compliance: ['view'] }, 'No sales')).toEqual({
        what: [],
        kycSearch: 0,
        csvMentionsKyc: false,
        graceListed: false,
      })
      expect(await seen(tx, w, { sales: ['view'] }, 'Sales, no compliance')).toEqual({
        what: ['Added a buyer · Chidi Eze'],
        kycSearch: 0,
        csvMentionsKyc: false,
        graceListed: true,
      })
      expect(await seen(tx, w, { sales: ['view'], compliance: ['view'] }, 'Both')).toMatchObject({
        what: [
          'Added a buyer · Chidi Eze',
          'Opened the ID scan · Chidi Eze',
          'Saved KYC details · Chidi Eze',
        ],
        kycSearch: 2,
        csvMentionsKyc: true,
        graceListed: true,
      })
    }))
})

describe('7–8. KYC documents', () => {
  it('names a document by its kind, never its uploaded name', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org)
      await createKyc(tx, w.org, chidi, { savedBy: w.grace.user })
      const card = await clientAs(tx, w.kunle.user).client.sales.kyc.get({ contactId: chidi.id })
      expect(card.idScan?.name).toBe('ID scan')
      expect(JSON.stringify(card)).not.toContain('Passport.jpg')
    }))

  it('takes an ID scan only as a photo, and a CAC certificate as a PDF', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org)
      const pdf = await createKycFile(tx, w.org, {
        uploadedBy: w.grace.user,
        storage: w.storage,
        pdf: true,
      })
      await expect(
        saveKyc(await w.ctx(w.grace.user), saveKycInput.parse(completeKyc(chidi.id, 1, pdf.id))),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'file_type' } })
      const company = await createBuyer(tx, w.org, {
        kind: 'company',
        name: 'Ebube Holdings Ltd',
        phone: '+23412704455',
        country: 'NG',
        rcNumber: 'RC 1567234',
      })
      const cac = await createKycFile(tx, w.org, {
        uploadedBy: w.grace.user,
        storage: w.storage,
        pdf: true,
      })
      const scan = await kycUpload(tx, w, w.grace.user)
      const saved = await saveKyc(
        await w.ctx(w.grace.user),
        saveKycInput.parse({
          contactId: company.id,
          expectedVersion: 1,
          directorName: 'Ebube Nwosu',
          idType: 'nin',
          idNumber: '00015672340',
          idScanFileId: scan.id,
          cacFileId: cac.id,
          sourceOfFunds: 'business',
          pep: false,
        }),
      )
      expect(saved).toMatchObject({
        status: 'pending',
        cacCertificate: { contentType: 'application/pdf' },
      })
    }))
})

describe('9. vendor audit rows', () => {
  it("record the vendor's own roles, never the buyer role", () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const bua = await createVendor(tx, w.org, { phone: '0803 000 4101' })
      const owner = await w.ctx(w.org.owner)
      await addBuyer(owner, createBuyerInput.parse({ contactId: bua.id, country: 'NG' }))
      await updateVendor(
        owner,
        updateVendorInput.parse({
          id: bua.id,
          expectedVersion: 2,
          roles: ['vendor', 'contractor'],
        }),
      )
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(eq(auditEvents.targetId, bua.id), eq(auditEvents.action, 'projects.vendor.updated')),
        )
      expect(event).toMatchObject({
        before: { roles: ['Vendor'] },
        after: { roles: ['Vendor', 'Contractor'] },
      })
    }))
})

describe('10. key rotation and its audit commit together', () => {
  it('changes no key when the audit row fails', () =>
    withRollback(async (tx) => {
      const w = await buyersWorld(tx)
      const chidi = await createBuyer(tx, w.org)
      const { sealed } = await createKyc(tx, w.org, chidi, { savedBy: w.grace.user })
      await expect(
        tx.transaction((inner) =>
          rotateDataKey(inner, w.org.id, keyring(), async () => {
            throw new Error('audit failed')
          }),
        ),
      ).rejects.toThrow('audit failed')
      const keys = await tx
        .select({ id: organizationDataKeys.id, status: organizationDataKeys.status })
        .from(organizationDataKeys)
        .where(eq(organizationDataKeys.organizationId, w.org.id))
      expect(keys).toEqual([{ id: sealed.keyId, status: 'active' }])
    }))
})

describe('11. an ID already on a buyer outside the caller’s scope', () => {
  it('is refused without naming them', () => {
    const other = { id: '01936f1e-8b2a-7c3d-9e4f-5a6b7c8d9e0f', name: 'Chidi Eze' }
    expect(idNumberTaken('NIN', { ...other, inScope: true })).toMatchObject({
      message: "This NIN is already on Chidi Eze's KYC. Open Chidi Eze.",
      data: { reason: 'id_number_taken', contact: other },
    })
    const hidden = idNumberTaken('NIN', { ...other, inScope: false })
    expect(hidden.message).toBe("This NIN is already on another buyer's KYC.")
    expect(JSON.stringify(hidden.data)).not.toContain('Chidi')
  })
})
