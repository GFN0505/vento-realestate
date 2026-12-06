import { DOWNLOAD_URL_SECONDS } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { auditEvents, entities, files, purchaseOrders } from '@/db/schema'
import { PoDocument } from '@/documents/pdf/po-document'
import { renderPdf } from '@/documents/pdf/render'
import { withRollback } from '@/test/db'
import { createPurchaseOrder } from '@/test/factories'
import { poPdfLink } from './po-pdf.service'
import { poSnapshot } from './po-snapshot'
import { procurementWorld } from './procurement.test-world'

// The PO's PDF (decision 0037): drawn from the snapshot frozen at approval, stored once under the
// generated purpose, served by a 5-minute link that is audited. Concurrent first downloads are in
// purchasing.concurrency.test.ts (they need real commits).

const NOW = Date.now()

describe('projects.po.pdfLink', () => {
  it('renders the issued PO once, stores it as a generated PDF and audits each link', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
      const ctx = await w.ctxOf(w.kunle.user)
      const first = await poPdfLink(ctx, { id: po.id, disposition: 'attachment' })
      expect(first.fileName).toBe(`${po.reference}.pdf`)
      expect(new Date(first.expiresAt).getTime() - NOW).toBeLessThanOrEqual(
        (DOWNLOAD_URL_SECONDS + 60) * 1000,
      )
      const [row] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, po.id))
      const [file] = await tx
        .select()
        .from(files)
        .where(eq(files.id, row?.pdfFileId ?? ''))
      expect(file).toMatchObject({
        purpose: 'purchase_order_pdf',
        status: 'ready',
        contentType: 'application/pdf',
        originalName: `${po.reference}.pdf`,
        uploadedByUserId: w.kunle.user.id,
      })
      expect(file?.attachedAt).not.toBeNull()
      const bytes = await w.storage.readRange(file?.objectKey ?? '', 0, 4)
      expect(new TextDecoder().decode(bytes)).toBe('%PDF-')
      await poPdfLink(ctx, { id: po.id, disposition: 'inline' })
      const stored = await tx.select().from(files).where(eq(files.organizationId, w.org.id))
      expect(stored.filter((f) => f.purpose === 'purchase_order_pdf')).toHaveLength(1)
      const events = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'projects.file.link_issued'),
          ),
        )
      expect(
        events.map((e) => (e.metadata as { disposition?: string } | null)?.disposition),
      ).toEqual(['attachment', 'inline'])
      expect(events[0]?.metadata).toMatchObject({ purpose: 'purchase_order_pdf', poId: po.id })
    }))

  it('draws from the snapshot: a company renamed after approval doesn’t change the document', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
      await tx.update(entities).set({ name: 'Renamed Ltd' }).where(eq(entities.id, w.victoria.id))
      const [row] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, po.id))
      const snapshot = poSnapshot.parse(row?.issuedSnapshot)
      expect(snapshot).toMatchObject({
        reference: po.reference,
        company: { name: 'Victoria Gardens Dev. Ltd', organizationName: 'Vento Homes Ltd' },
        vendor: { name: 'BUA Distributors Ltd', tin: '12345678-0001' },
        subtotal: '19600000.00',
        vat: { rate: '7.5000', amount: '1470000.00' },
        total: '21070000.00',
      })
      const pdf = await renderPdf(createElement(PoDocument, { snapshot }))
      expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe('%PDF-')
    }))

  it('refuses a PO that isn’t issued yet, and one outside the viewer’s projects', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const draft = await createPurchaseOrder(tx, w.org, w.vg, w.bua)
      await expect(
        poPdfLink(await w.ctxOf(w.kunle.user), { id: draft.id, disposition: 'attachment' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'po_not_issued' } })
      const issued = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
      await expect(
        poPdfLink(await w.ctxOf(w.funmi.user), { id: issued.id, disposition: 'attachment' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('never lets anyone upload a file posing as a PO document', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      await expect(
        w.as(w.kunle.user).files.startUpload({
          purpose: 'purchase_order_pdf',
          name: 'PO-0001.pdf',
          type: 'application/pdf',
          size: 1000,
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})

describe('projects.po.pdfLink when the snapshot can’t be read', () => {
  it('answers pdf_failed and stores nothing', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
      // Corrupt it past the guard that keeps an issued snapshot fixed.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx
        .update(purchaseOrders)
        .set({ issuedSnapshot: { version: 99 } })
        .where(eq(purchaseOrders.id, po.id))
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(
        poPdfLink(await w.ctxOf(w.kunle.user), { id: po.id, disposition: 'attachment' }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'pdf_failed' } })
      const [row] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, po.id))
      expect(row?.pdfFileId).toBeNull()
    }))
})
