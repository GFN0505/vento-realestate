import {
  MIB,
  type SaveBrandingInput,
  saveBrandingInput,
  saveCompanyBrandingInput,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { sampleLogoPng } from '@/db/sample-files'
import { auditEvents, brandings, files } from '@/db/schema'
import { incomingKey } from '@/storage'
import { createMemoryStorage } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createEntity,
  createMember,
  createOrganization,
  createReadyFile,
  type TestUser,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { brandFor } from './brand-for'
import { getBranding, saveBranding, saveCompanyBranding } from './branding.service'
import { previewBranding } from './branding-preview'

// Settings → Branding (plan §5, decision 0045): the organization's brand and a company's own,
// socials normalised, colours made readable, the logo a kept brand_logo upload of this
// organization, every save audited with who changed what, and nothing outside a person's reach.

async function world(tx: DbOrTx) {
  const org = await createOrganization(tx)
  const victoria = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
  const parkview = await createEntity(tx, org, { name: 'Parkview Residences SPV Ltd' })
  const funmi = await createMember(tx, org, {
    role: 'admin',
    name: 'Funmi Akande',
    entityIds: [parkview.id],
  })
  const viewer = await createMember(tx, org, { role: 'viewer', name: 'Tobi Adams' })
  const storage = createMemoryStorage()
  const ctx = (user: TestUser) => contextFor(tx, user, org, storage)
  return { org, victoria, parkview, funmi, viewer, storage, ctx }
}

const input = (fields: Partial<SaveBrandingInput> = {}) =>
  saveBrandingInput.parse({
    expectedVersion: 0,
    logoFileId: null,
    primary: '#14532D',
    accent: null,
    phone: null,
    email: null,
    address: null,
    website: null,
    tagline: 'Homes built to last',
    whatsapp: null,
    instagram: null,
    facebook: null,
    xHandle: null,
    tiktok: null,
    ...fields,
  })

describe('branding fields', () => {
  it('normalises WhatsApp to +234 and handles without @ or the site', () => {
    const out = input({
      whatsapp: '0801 234 5678',
      instagram: '@ventohomes',
      facebook: 'https://www.facebook.com/ventohomes',
      xHandle: 'x.com/ventohomes',
      tiktok: '@vento.homes',
    })
    expect(out).toMatchObject({
      whatsapp: '+2348012345678',
      instagram: 'ventohomes',
      facebook: 'ventohomes',
      xHandle: 'ventohomes',
      tiktok: 'vento.homes',
    })
    expect(saveBrandingInput.safeParse({ ...out, instagram: 'not a handle!' }).success).toBe(false)
    expect(saveBrandingInput.safeParse({ ...out, whatsapp: '12' }).success).toBe(false)
  })
})

describe('saveBranding', () => {
  it('saves the organization brand, keeps the logo, audits a diff with a logo marker only', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const owner = await w.ctx(w.org.owner)
      const logo = await createReadyFile(tx, w.org, {
        uploadedBy: w.org.owner,
        purpose: 'brand_logo',
        storage: w.storage,
      })
      const view = await saveBranding(
        owner,
        input({ logoFileId: logo.id, whatsapp: '08012345678', instagram: '@ventohomes' }),
      )
      expect(view.organization).toMatchObject({
        primary: '#14532D',
        whatsapp: '+2348012345678',
        instagram: 'ventohomes',
        version: 1,
      })
      const [kept] = await tx.select().from(files).where(eq(files.id, logo.id))
      expect(kept?.attachedAt).not.toBeNull()
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'platform.branding.updated'),
          ),
        )
      expect(JSON.stringify(event?.after)).not.toContain(logo.id)
      // The same save again writes nothing.
      await saveBranding(
        owner,
        input({
          expectedVersion: 1,
          logoFileId: logo.id,
          whatsapp: '08012345678',
          instagram: 'ventohomes',
        }),
      )
      const [row] = await tx.select().from(brandings).where(eq(brandings.organizationId, w.org.id))
      expect(row?.version).toBe(1)
    }))

  it('a stale save is CONFLICT naming who changed it', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const owner = await w.ctx(w.org.owner)
      await saveBranding(owner, input())
      await expect(saveBranding(owner, input({ tagline: 'Later' }))).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'stale', changedByName: 'Olumide Bankole' },
      })
    }))

  it("refuses someone else's upload, another purpose's file and another organization's", () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const owner = await w.ctx(w.org.owner)
      const other = await createOrganization(tx, { name: 'Lekki Partners Ltd' })
      const theirs = await createReadyFile(tx, w.org, {
        uploadedBy: w.funmi.user,
        purpose: 'brand_logo',
        storage: w.storage,
      })
      const scan = await createReadyFile(tx, w.org, { uploadedBy: w.org.owner, storage: w.storage })
      const foreign = await createReadyFile(tx, other, {
        uploadedBy: other.owner,
        purpose: 'brand_logo',
        storage: w.storage,
      })
      for (const file of [theirs, scan, foreign]) {
        await expect(saveBranding(owner, input({ logoFileId: file.id }))).rejects.toMatchObject({
          code: 'BAD_REQUEST',
          data: { reason: 'file_unavailable' },
        })
      }
    }))
})

describe('saveCompanyBranding', () => {
  it("a company's own brand applies to its outputs; Same as goes back to the organization's", () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const owner = await w.ctx(w.org.owner)
      await saveBranding(owner, input())
      const own = saveCompanyBrandingInput.parse({
        ...input({ primary: '#1E3A8A', tagline: 'City living' }),
        entityId: w.parkview.id,
        mode: 'own',
      })
      const view = await saveCompanyBranding(owner, own)
      expect(view.company).toMatchObject({ mode: 'own', name: 'Parkview Residences SPV Ltd' })
      expect((await brandFor(tx, w.org.id, w.parkview.id)).tagline).toBe('City living')
      expect((await brandFor(tx, w.org.id, w.victoria.id)).tagline).toBe('Homes built to last')
      await saveCompanyBranding(owner, { entityId: w.parkview.id, mode: 'same' })
      expect((await brandFor(tx, w.org.id, w.parkview.id)).source).toBe('organization')
      const actions = await tx
        .select({ action: auditEvents.action })
        .from(auditEvents)
        .where(eq(auditEvents.organizationId, w.org.id))
      expect(
        actions.filter((a) => a.action === 'platform.branding.company_override_set'),
      ).toHaveLength(2)
    }))

  it("a company outside a person's reach, or another organization's, is NOT_FOUND", () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const funmi = await w.ctx(w.funmi.user)
      await expect(
        saveCompanyBranding(funmi, { entityId: w.victoria.id, mode: 'same' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(getBranding(funmi, { entityId: w.victoria.id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      const other = await createOrganization(tx, { name: 'Lekki Partners Ltd' })
      const theirs = await createEntity(tx, other, { name: 'Lekki Pearl Estates Ltd' })
      const owner = await w.ctx(w.org.owner)
      await expect(
        saveCompanyBranding(owner, { entityId: theirs.id, mode: 'same' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('only all-company Settings editors save the organization brand (router)', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const funmi = clientAs(tx, w.funmi.user, { storage: w.storage }).client
      await expect(funmi.branding.save(input())).rejects.toMatchObject({ code: 'FORBIDDEN' })
      const viewer = clientAs(tx, w.viewer.user, { storage: w.storage }).client
      await expect(viewer.branding.save(input())).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(viewer.branding.get({})).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(funmi.branding.get({})).resolves.toMatchObject({ can: { edit: false } })
    }))
})

describe('previewBranding', () => {
  it('draws the specimen with the draft and says when a colour was deepened', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const owner = await w.ctx(w.org.owner)
      const preview = await previewBranding(owner, {
        ...input({ accent: '#FDE68A', whatsapp: '08012345678' }),
        entityId: undefined,
      })
      expect(preview.deepened).toBe(true)
      expect(preview.sheetHtml).toContain('Sample Gardens')
      expect(preview.sheetHtml).toContain('+234 801 234 5678')
      expect(preview.sheetHtml).not.toContain('Vento Real Estate')
    }))

  it("draws a company's own branding in the company's name", () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const owner = await w.ctx(w.org.owner)
      const preview = await previewBranding(owner, { ...input({}), entityId: w.parkview.id })
      expect(preview.sheetHtml).toContain('<p class="wordmark">Parkview Residences SPV Ltd</p>')
      expect(preview.letterHeadHtml).toContain('Parkview Residences SPV Ltd')
      expect(preview.letterHeadHtml).not.toContain(w.org.name)
    }))
})

describe('brand_logo uploads', () => {
  async function upload(
    tx: DbOrTx,
    w: Awaited<ReturnType<typeof world>>,
    body: Uint8Array,
    type: string,
  ) {
    const client = clientAs(tx, w.org.owner, { storage: w.storage }).client
    const started = await client.files.startUpload({
      purpose: 'brand_logo',
      name: type === 'image/svg+xml' ? 'logo.svg' : 'logo.png',
      size: body.length,
      type,
    })
    const [row] = await tx
      .select({ uploadId: files.uploadId })
      .from(files)
      .where(eq(files.id, started.fileId))
    const parts = w.storage.uploadAll(
      incomingKey(w.org.id, started.fileId),
      row?.uploadId ?? '',
      body,
    )
    return client.files.completeUpload({ fileId: started.fileId, parts })
  }

  it('takes a PNG at least 400 px wide; refuses 300 px, an SVG and over 2 MB', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const done = await upload(tx, w, sampleLogoPng([20, 83, 45], 480, 160), 'image/png')
      expect(done).toMatchObject({ contentType: 'image/png' })
      // Measured once at upload so a public view never reads the file to size the logo.
      const [sized] = await tx
        .select({ width: files.imageWidth, height: files.imageHeight })
        .from(files)
        .where(eq(files.id, done.fileId))
      expect(sized).toEqual({ width: 480, height: 160 })
      await expect(
        upload(tx, w, sampleLogoPng([20, 83, 45], 300, 100), 'image/png'),
      ).rejects.toMatchObject({
        data: { reason: 'logo_invalid' },
      })
      const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="500"/>')
      await expect(upload(tx, w, svg, 'image/svg+xml')).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      })
      await expect(upload(tx, w, new Uint8Array(3 * MIB), 'image/png')).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      })
    }))
})
