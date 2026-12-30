import { type CreditNoteSnapshot, creditNoteSnapshot } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { createElement } from 'react'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { files, whtCreditNotes } from '@/db/schema'
import { loadLogo } from '@/documents/pdf/brand'
import { renderPdf } from '@/documents/pdf/render'
import { WhtCreditNoteDocument } from '@/documents/pdf/wht-credit-note'
import { conflict, notFound } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { recordAudit } from '@/modules/audit/audit.service'
import { signDownload, storeGenerated } from '@/modules/files/files.records'
import { CREDIT_NOTE_TARGET } from './approvals-keys'
import { taxCompany } from './scope'

// A credit note's PDF (Finance slice 10 plan §5; decision 0037), as receipts' (receipt-delivery):
// drawn from the snapshot frozen at the remittance with no lock held; then, under the note's
// row lock, a file stored meanwhile wins, so two first downloads store one file. Stored under
// `wht_credit_note_pdf`; each download signs a 5-minute link and is audited. A render failure is
// `pdf_failed` and changes nothing. PR 4 adds the "Cancelled" re-render.

/** What drawing and storing a PDF needs: the drain passes the person who asked for the email. */
export type PdfCtx = Pick<ServiceContext, 'db' | 'organizationId' | 'storage'> & {
  user: { id: string; name: string }
}

export type StoredPdf = { fileId: string; snapshot: CreditNoteSnapshot; fileName: string }

const pdfFailed = () => conflict('pdf_failed', "We couldn't make the PDF. Try again.")

const fileNameOf = (s: CreditNoteSnapshot) => `${s.number}.pdf`

async function noteRow(db: DbOrTx, organizationId: string, id: string, lock: boolean) {
  const query = db
    .select({
      id: whtCreditNotes.id,
      entityId: whtCreditNotes.entityId,
      remittanceId: whtCreditNotes.remittanceId,
      pdfFileId: whtCreditNotes.pdfFileId,
      snapshot: whtCreditNotes.snapshot,
    })
    .from(whtCreditNotes)
    .where(and(eq(whtCreditNotes.organizationId, organizationId), eq(whtCreditNotes.id, id)))
  const [row] = lock ? await query.for('update') : await query
  if (!row) throw notFound()
  return row
}

/** The note's PDF bytes, drawn from its snapshot in the developer's branding. */
export async function drawCreditNote(
  ctx: Pick<PdfCtx, 'db' | 'storage' | 'organizationId'>,
  s: CreditNoteSnapshot,
): Promise<Uint8Array> {
  const logo = await loadLogo(ctx.db, ctx.storage, ctx.organizationId, s.brand.logoFileId)
  return renderPdf(
    createElement(WhtCreditNoteDocument, {
      snapshot: s,
      logo: logo
        ? {
            data: logo.bytes,
            format: logo.kind === 'png' ? 'png' : 'jpg',
            width: logo.width,
            height: logo.height,
          }
        : null,
    }),
  )
}

/** The note's stored PDF, made when missing. CONFLICT `pdf_failed` when it can't be drawn. */
export async function storedCreditNotePdf(ctx: PdfCtx, noteId: string): Promise<StoredPdf> {
  const seen = await noteRow(ctx.db, ctx.organizationId, noteId, false)
  const parsed = creditNoteSnapshot.safeParse(seen.snapshot)
  if (!parsed.success) throw pdfFailed()
  const snapshot = parsed.data
  const fileName = fileNameOf(snapshot)
  if (seen.pdfFileId) return { fileId: seen.pdfFileId, snapshot, fileName }
  let bytes: Uint8Array
  try {
    bytes = await drawCreditNote(ctx, snapshot)
  } catch (error) {
    logger.error('WHT credit note PDF render failed', {
      organizationId: ctx.organizationId,
      creditNoteId: noteId,
      error: error instanceof Error ? error.name : 'unknown',
    })
    throw pdfFailed()
  }
  return ctx.db.transaction(async (tx) => {
    const row = await noteRow(tx, ctx.organizationId, noteId, true)
    if (row.pdfFileId) return { fileId: row.pdfFileId, snapshot, fileName }
    const file = await storeGenerated(tx, ctx, {
      purpose: 'wht_credit_note_pdf',
      bytes,
      contentType: 'application/pdf',
      name: fileName,
    })
    await tx
      .update(whtCreditNotes)
      .set({ pdfFileId: file.id, updatedAt: sql`now()` })
      .where(
        and(eq(whtCreditNotes.organizationId, ctx.organizationId), eq(whtCreditNotes.id, noteId)),
      )
    return { fileId: file.id, snapshot, fileName }
  })
}

/** A stored file's bytes (an email attachment). */
export async function storedBytes(
  ctx: Pick<PdfCtx, 'db' | 'organizationId' | 'storage'>,
  fileId: string,
): Promise<Buffer> {
  const [f] = await ctx.db
    .select({ objectKey: files.objectKey })
    .from(files)
    .where(and(eq(files.organizationId, ctx.organizationId), eq(files.id, fileId)))
  if (!f) throw pdfFailed()
  const chunks: Uint8Array[] = []
  for await (const chunk of await ctx.storage.readStream(f.objectKey)) chunks.push(chunk)
  return Buffer.concat(chunks)
}

/**
 * `taxes.creditNoteDownload`: a 5-minute link to the note's PDF, audited. NOT_FOUND for another
 * organization's note or a company out of the caller's scope; CONFLICT `pdf_failed`.
 */
export async function creditNotePdfLink(
  ctx: ServiceContext,
  noteId: string,
): Promise<{ url: string; fileName: string }> {
  const note = await noteRow(ctx.db, ctx.organizationId, noteId, false)
  await taxCompany(ctx.db, ctx, note.entityId, { write: false })
  const { fileId, snapshot, fileName } = await storedCreditNotePdf(ctx, noteId)
  const link = await signDownload(ctx, fileId, {
    purpose: 'wht_credit_note_pdf',
    disposition: 'inline',
    filename: fileName,
  })
  await recordAudit(ctx.db, {
    organizationId: ctx.organizationId,
    action: 'finance.wht_credit_note.link_issued',
    actor: actorOf(ctx),
    target: { type: CREDIT_NOTE_TARGET, id: noteId, label: snapshot.number },
    metadata: {
      entityId: note.entityId,
      remittanceId: note.remittanceId,
      fileId,
      disposition: 'inline',
    },
  })
  return { url: link.url, fileName }
}
