import type { pdfLinkInput } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { createElement } from 'react'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { purchaseOrders } from '@/db/schema'
import { PoDocument } from '@/documents/pdf/po-document'
import { renderPdf } from '@/documents/pdf/render'
import { conflict } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { recordAudit } from '@/modules/audit/audit.service'
import { signDownload, storeGenerated } from '@/modules/files/files.records'
import { poProjectId } from './po-access'
import { poSnapshot } from './po-snapshot'
import { loadProject, projectTarget } from './project-access'

// The PO's PDF (decision 0037): drawn from the snapshot frozen at approval, rendered on the
// first download with the PO row locked (so two clicks render once), stored under the generated
// `purchase_order_pdf` purpose and recorded on the PO. Every download after that signs the
// stored file. Each link is audited. A render failure never touches the PO.

export type PdfLink = { url: string; expiresAt: string; fileName: string }

/** Renders and stores the PDF unless another call already did; returns the file id. */
async function storedPdf(
  tx: DbOrTx,
  ctx: ServiceContext,
  po: { id: string; reference: string },
): Promise<string> {
  const [locked] = await tx
    .select({ pdfFileId: purchaseOrders.pdfFileId, snapshot: purchaseOrders.issuedSnapshot })
    .from(purchaseOrders)
    .where(and(eq(purchaseOrders.organizationId, ctx.organizationId), eq(purchaseOrders.id, po.id)))
    .for('update')
  if (locked?.pdfFileId) return locked.pdfFileId
  let bytes: Uint8Array
  try {
    // A snapshot that doesn't read is a failed render too: never a 500, never its contents logged.
    const snapshot = poSnapshot.safeParse(locked?.snapshot)
    if (!snapshot.success) throw new TypeError('PO snapshot does not match its schema')
    bytes = await renderPdf(createElement(PoDocument, { snapshot: snapshot.data }))
  } catch (error) {
    logger.error('PO PDF render failed', {
      organizationId: ctx.organizationId,
      poId: po.id,
      error: error instanceof Error ? error.name : 'unknown',
    })
    throw conflict('pdf_failed', "We couldn't make the PDF. Try again.")
  }
  const file = await storeGenerated(tx, ctx, {
    purpose: 'purchase_order_pdf',
    bytes,
    contentType: 'application/pdf',
    name: `${po.reference}.pdf`,
  })
  await tx
    .update(purchaseOrders)
    .set({ pdfFileId: file.id })
    .where(and(eq(purchaseOrders.organizationId, ctx.organizationId), eq(purchaseOrders.id, po.id)))
  return file.id
}

/**
 * A 5-minute link to the issued PO's PDF (projects.view), made and stored on the first call.
 * CONFLICT `po_not_issued` before approval, `pdf_failed` when it can't be drawn.
 */
export async function poPdfLink(
  ctx: ServiceContext,
  input: z.output<typeof pdfLinkInput>,
): Promise<PdfLink> {
  const projectId = await poProjectId(ctx.db, ctx, input.id)
  return ctx.db.transaction(async (tx) => {
    const p = await loadProject(tx, ctx, projectId)
    const [po] = await tx
      .select({
        id: purchaseOrders.id,
        reference: purchaseOrders.reference,
        entityId: purchaseOrders.entityId,
        total: purchaseOrders.total,
        approvedAt: purchaseOrders.approvedAt,
        pdfFileId: purchaseOrders.pdfFileId,
      })
      .from(purchaseOrders)
      .where(
        and(eq(purchaseOrders.organizationId, ctx.organizationId), eq(purchaseOrders.id, input.id)),
      )
    if (!po) throw new Error('PO in scope but not found')
    if (!po.approvedAt) {
      throw conflict(
        'po_not_issued',
        `${po.reference} isn't issued yet. Its PDF is made once it's approved.`,
      )
    }
    const fileId = po.pdfFileId ?? (await storedPdf(tx, ctx, po))
    const fileName = `${po.reference}.pdf`
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.file.link_issued',
      actor: actorOf(ctx),
      target: projectTarget(p),
      metadata: {
        purpose: 'purchase_order_pdf',
        poId: po.id,
        reference: po.reference,
        entityId: po.entityId,
        fileId,
        disposition: input.disposition,
      },
    })
    const link = await signDownload({ ...ctx, db: tx }, fileId, {
      purpose: 'purchase_order_pdf',
      disposition: input.disposition,
      filename: fileName,
    })
    return { ...link, fileName }
  })
}
