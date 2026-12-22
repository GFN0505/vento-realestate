import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { auditEvents } from '@/db/schema'
import { withRollback } from '@/test/db'
import {
  createGoodsReceipt,
  createOrganization,
  createPhotoFiles,
  createProject,
  createPurchaseOrder,
  createVendor,
  setStage,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { signPhotoFiles } from './diary-photos'
import { procurementWorld } from './procurement.test-world'

// Delivery-note photo links (slice 4 PR 7): signed only for the files stored on a receipt the
// member reaches through its project, in the receipt's photo order, audited once per call.

type World = Awaited<ReturnType<typeof procurementWorld>>

async function vgReceipt(w: World, options: { photos?: number; reversed?: boolean } = {}) {
  const po = await createPurchaseOrder(w.tx, w.org, w.vg, w.bua, { status: 'approved' })
  return createGoodsReceipt(w.tx, w.org, po, {
    lines: [{ accepted: '500' }],
    photos: options.photos ?? 1,
    reversed: options.reversed ? {} : undefined,
  })
}

async function linkAudits(tx: DbOrTx, organizationId: string) {
  return tx
    .select({ targetId: auditEvents.targetId, metadata: auditEvents.metadata })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.organizationId, organizationId),
        eq(auditEvents.action, 'projects.file.link_issued'),
      ),
    )
}

/** The object key's file id: memory-driver links end in `/<org>/<fileId>?…`. */
const fileIdIn = (url: string) => new URL(url).pathname.split('/').at(-1)

describe('goods.photoLinks', () => {
  it('links every photo, full and thumbnail, in the receipt’s order, audited once', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const receipt = await vgReceipt(w, { photos: 3 })
      const out = await w.as(w.kunle.user).projects.goods.photoLinks({ receiptId: receipt.id })
      expect(out.photos.map((p) => p.fileId)).toEqual(receipt.photos.map((p) => p.fileId))
      expect(out.photos.map((p) => fileIdIn(p.url))).toEqual(receipt.photos.map((p) => p.fileId))
      expect(out.photos.map((p) => fileIdIn(p.thumbUrl))).toEqual(
        receipt.photos.map((p) => p.thumbFileId),
      )
      const disposition = new URL(out.photos[0]?.url ?? '').searchParams.get(
        'response-content-disposition',
      )
      expect(disposition).toMatch(/^inline; filename="Delivery note\.jpg"/)
      expect(out.expiresAt).not.toBeNull()
      expect(await linkAudits(tx, w.org.id)).toEqual([
        {
          targetId: w.vg.id,
          metadata: {
            receiptId: receipt.id,
            purpose: 'delivery_note',
            disposition: 'inline',
            count: 3,
          },
        },
      ])
    }))

  it('links the photos of a reversed receipt', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const receipt = await vgReceipt(w, { reversed: true })
      const out = await w.as(w.aisha.user).projects.goods.photoLinks({ receiptId: receipt.id })
      expect(out.photos).toHaveLength(1)
    }))

  it('never signs a site photo, on the receipt or anywhere else', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const receipt = await vgReceipt(w, { photos: 1 })
      // The database refuses a receipt photo row pointing at site photos; one elsewhere in the
      // organization is never among a receipt's links.
      const site = await createPhotoFiles(tx, w.org, {
        uploadedBy: w.kunle.user,
        purpose: 'site_photo',
        attached: true,
      })
      const out = await w.as(w.kunle.user).projects.goods.photoLinks({ receiptId: receipt.id })
      const linked = out.photos.flatMap((p) => [fileIdIn(p.url), fileIdIn(p.thumbUrl)])
      expect(linked).toEqual([receipt.photos[0]?.fileId, receipt.photos[0]?.thumbFileId])
      // And the signer itself refuses a site photo asked for as a delivery note.
      const smuggled = await signPhotoFiles(
        tx,
        await w.ctxOf(w.kunle.user),
        [site.fileId, site.thumbFileId],
        { target: { type: 'project', id: w.vg.id }, meta: {} },
        'delivery_note',
      )
      expect(smuggled).toEqual({ urls: new Map(), expiresAt: null })
    }))

  it('is not found for another organization’s receipt, writing no audit', () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      const theirs = await createOrganization(tx)
      const project = await createProject(tx, theirs, { status: 'in_construction' })
      const vendor = await createVendor(tx, theirs)
      const po = await createPurchaseOrder(tx, theirs, project, vendor, { status: 'approved' })
      const receipt = await createGoodsReceipt(tx, theirs, po, { lines: [{ accepted: '500' }] })
      const { client } = clientAs(tx, mine.owner)
      await expect(
        client.projects.goods.photoLinks({ receiptId: receipt.id }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect(await linkAudits(tx, theirs.id)).toEqual([])
    }))

  it('is not found outside the member’s projects', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const receipt = await vgReceipt(w)
      await expect(
        w.as(w.funmi.user).projects.goods.photoLinks({ receiptId: receipt.id }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect(await linkAudits(tx, w.org.id)).toEqual([])
    }))

  it('is not found while procurement is off', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const receipt = await vgReceipt(w)
      await setStage(tx, 'projects.procurement', 'off')
      await expect(
        w.as(w.olumide.user).projects.goods.photoLinks({ receiptId: receipt.id }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})
