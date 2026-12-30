import { lagosTodayIso, RECEIPT_HELD_MESSAGE } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { createElement } from 'react'
import { actorOf, type ServiceContext } from '@/access/context'
import { SYSTEM_ACTOR } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { contacts, files, receiptReversals, receipts } from '@/db/schema'
import { loadLogo } from '@/documents/pdf/brand'
import { ReceiptDocument, type ReceiptReversalMark } from '@/documents/pdf/receipt'
import { renderPdf } from '@/documents/pdf/render'
import { type Mailer, withSafeHeaders } from '@/email/mailer'
import { receiptEmail } from '@/email/templates/receipt'
import { errorSummary } from '@/lib/error-summary'
import { conflict, notFound } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { recordAudit } from '@/modules/audit/audit.service'
import { signDownload, storeGenerated } from '@/modules/files/files.records'
import { RECEIPT_TARGET } from './receipt-access'
import { type ReceiptSnapshot, receiptSnapshot } from './receipt-snapshot'

// A receipt's PDF and email (payments plan §7, decision 0037): rendered after the transaction
// that recorded (or cleared) it, stored once under `receipt_pdf`, and signed on each download.
// Held cash has neither until it's cleared. A reversed receipt gets a "Reversed on …" re-render
// on its first download after reversal; the original stays. A render or email failure never
// undoes the receipt: the next download retries, and the person can email it again.

/**
 * Who delivers: the person who recorded or asked, or nobody (`user: null`) for Paystack's own
 * receipts after the settle commits (Finance slice 12, decision 0089): their PDF names no
 * uploader and their emailed audit reads System.
 */
export type DeliveryCtx = Pick<ServiceContext, 'db' | 'organizationId' | 'storage'> & {
  user: ServiceContext['user'] | null
}

const deliveredBy = (ctx: DeliveryCtx) => (ctx.user ? actorOf({ user: ctx.user }) : SYSTEM_ACTOR)

export type Emailed = 'sent' | 'failed' | 'skipped'

type ReceiptFileRow = {
  id: string
  number: number | null
  status: 'recorded' | 'held' | 'reversed'
  heldAt: Date | null
  clearedAt: Date | null
  pdfFileId: string | null
  reversedPdfFileId: string | null
  contactId: string
  snapshot: unknown
}

const fileColumns = {
  id: receipts.id,
  number: receipts.number,
  status: receipts.status,
  heldAt: receipts.heldAt,
  clearedAt: receipts.clearedAt,
  pdfFileId: receipts.pdfFileId,
  reversedPdfFileId: receipts.reversedPdfFileId,
  contactId: receipts.contactId,
  snapshot: receipts.snapshot,
}

const pdfFailed = () => conflict('pdf_failed', "We couldn't make the PDF. Try again.")

/** Held cash never cleared (still held, or reversed while held): nothing was ever issued. */
export function neverIssued(r: Pick<ReceiptFileRow, 'status' | 'heldAt' | 'clearedAt'>): boolean {
  return r.status === 'held' || (r.heldAt !== null && r.clearedAt === null)
}

const fileNameOf = (r: { snapshot: ReceiptSnapshot; status: string }) =>
  `${r.snapshot.number}${r.status === 'reversed' ? '-reversed' : ''}.pdf`

const fileOf = (r: ReceiptFileRow) => (r.status === 'reversed' ? r.reversedPdfFileId : r.pdfFileId)

async function receiptRow(db: DbOrTx, organizationId: string, id: string, lock: boolean) {
  const query = db
    .select(fileColumns)
    .from(receipts)
    .where(and(eq(receipts.organizationId, organizationId), eq(receipts.id, id)))
  const [row] = lock ? await query.for('update') : await query
  if (!row) throw notFound()
  return row
}

async function reversalMark(db: DbOrTx, organizationId: string, receiptId: string) {
  const [v] = await db
    .select({ at: receiptReversals.createdAt, approvedBy: receiptReversals.approvedBy })
    .from(receiptReversals)
    .where(
      and(
        eq(receiptReversals.organizationId, organizationId),
        eq(receiptReversals.receiptId, receiptId),
      ),
    )
  if (!v) return null
  const names = Array.isArray(v.approvedBy)
    ? v.approvedBy.map((a) => (typeof a === 'string' ? a : String((a as { name?: unknown }).name)))
    : []
  return { reversedOn: lagosTodayIso(v.at), approvedBy: names } satisfies ReceiptReversalMark
}

async function draw(ctx: DeliveryCtx, s: ReceiptSnapshot, reversed: ReceiptReversalMark | null) {
  const logo = await loadLogo(ctx.db, ctx.storage, ctx.organizationId, s.brand.logoFileId)
  return renderPdf(
    createElement(ReceiptDocument, {
      snapshot: s,
      reversed,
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

/**
 * The receipt's stored file (the reversed re-render for a reversed receipt), made when missing.
 * Drawn with no lock held; then, under the row's lock, a file stored meanwhile wins. CONFLICT
 * `receipt_held` for held cash, `pdf_failed` when it can't be drawn.
 */
async function storedFile(ctx: DeliveryCtx, receiptId: string) {
  const seen = await receiptRow(ctx.db, ctx.organizationId, receiptId, false)
  if (neverIssued(seen)) throw conflict('receipt_held', RECEIPT_HELD_MESSAGE)
  const ready = fileOf(seen)
  const parsed = receiptSnapshot.safeParse(seen.snapshot)
  if (!parsed.success) throw pdfFailed()
  if (ready) return { fileId: ready, row: seen, snapshot: parsed.data }
  const isReversed = seen.status === 'reversed'
  let bytes: Uint8Array
  try {
    const mark = isReversed ? await reversalMark(ctx.db, ctx.organizationId, receiptId) : null
    bytes = await draw(ctx, parsed.data, mark)
  } catch (error) {
    logger.error('Receipt PDF render failed', {
      organizationId: ctx.organizationId,
      receiptId,
      error: error instanceof Error ? error.name : 'unknown',
    })
    throw pdfFailed()
  }
  return ctx.db.transaction(async (tx) => {
    const row = await receiptRow(tx, ctx.organizationId, receiptId, true)
    const existing = fileOf(row)
    if (existing) return { fileId: existing, row, snapshot: parsed.data }
    // Reversed while we drew the live one: the next call draws the reversed one.
    if ((row.status === 'reversed') !== isReversed) throw pdfFailed()
    const file = await storeGenerated(tx, ctx, {
      purpose: 'receipt_pdf',
      bytes,
      contentType: 'application/pdf',
      name: fileNameOf({ snapshot: parsed.data, status: row.status }),
    })
    await tx
      .update(receipts)
      .set(
        isReversed
          ? { reversedPdfFileId: file.id, updatedAt: sql`now()` }
          : { pdfFileId: file.id, updatedAt: sql`now()` },
      )
      .where(and(eq(receipts.organizationId, ctx.organizationId), eq(receipts.id, receiptId)))
    return { fileId: file.id, row, snapshot: parsed.data }
  })
}

/** The buyer's email, or null: only this receipt's buyer, never anyone else. */
async function buyerEmail(db: DbOrTx, organizationId: string, contactId: string) {
  const [c] = await db
    .select({ email: contacts.email })
    .from(contacts)
    .where(and(eq(contacts.organizationId, organizationId), eq(contacts.id, contactId)))
  return c?.email ?? null
}

async function bytesOf(ctx: DeliveryCtx, fileId: string): Promise<Buffer> {
  const [f] = await ctx.db
    .select({ objectKey: files.objectKey })
    .from(files)
    .where(and(eq(files.organizationId, ctx.organizationId), eq(files.id, fileId)))
  if (!f) throw pdfFailed()
  const chunks: Uint8Array[] = []
  for await (const chunk of await ctx.storage.readStream(f.objectKey)) chunks.push(chunk)
  return Buffer.concat(chunks)
}

/** Sends the receipt to the buyer: 'sent', 'failed' or 'skipped' (no email). Never throws. */
export async function sendReceipt(
  ctx: DeliveryCtx,
  mailer: Mailer,
  receiptId: string,
): Promise<Emailed> {
  try {
    const { fileId, row, snapshot } = await storedFile(ctx, receiptId)
    if (row.status === 'reversed') return 'skipped'
    const to = await buyerEmail(ctx.db, ctx.organizationId, row.contactId)
    if (!to) return 'skipped'
    const email = receiptEmail(snapshot)
    const replyTo = snapshot.brand.contact?.email
    const result = await mailer.send(
      withSafeHeaders({
        to: to.toLowerCase(),
        ...email,
        tag: 'receipt',
        fromName: snapshot.company.name,
        // Decision 0045: replies reach the developer, never a Vento box.
        ...(replyTo && { replyTo: { name: snapshot.company.name, email: replyTo } }),
        attachments: [
          {
            name: fileNameOf({ snapshot, status: row.status }),
            contentType: 'application/pdf',
            content: await bytesOf(ctx, fileId),
          },
        ],
      }),
    )
    if (result.status !== 'sent') return result.status === 'skipped' ? 'skipped' : 'failed'
    await ctx.db.transaction(async (tx) => {
      await tx
        .update(receipts)
        .set({ emailedAt: sql`now()`, updatedAt: sql`now()` })
        .where(
          and(
            eq(receipts.organizationId, ctx.organizationId),
            eq(receipts.id, receiptId),
            sql`${receipts.emailedAt} is null`,
          ),
        )
      await recordAudit(tx, {
        organizationId: ctx.organizationId,
        action: 'finance.receipt.emailed',
        actor: deliveredBy(ctx),
        target: { type: RECEIPT_TARGET, id: receiptId, label: snapshot.number },
      })
    })
    return 'sent'
  } catch (error) {
    logger.error('Receipt email failed', {
      organizationId: ctx.organizationId,
      receiptId,
      ...errorSummary(error),
    })
    return 'failed'
  }
}

/**
 * After the record (or clear) committed: render the receipt, then email it when asked. Held cash
 * is neither drawn nor sent. A failure of either is reported, never thrown: the receipt stands.
 */
export async function deliverReceipt(
  ctx: DeliveryCtx,
  mailer: Mailer,
  core: { receiptId: string; held: boolean; emailReceipt: boolean },
): Promise<Emailed> {
  if (core.held) return 'skipped'
  if (!core.emailReceipt) {
    try {
      await storedFile(ctx, core.receiptId)
    } catch (error) {
      logger.warn('Receipt PDF not rendered after commit', {
        organizationId: ctx.organizationId,
        receiptId: core.receiptId,
        ...errorSummary(error),
      })
    }
    return 'skipped'
  }
  return sendReceipt(ctx, mailer, core.receiptId)
}

/**
 * A 5-minute link to the receipt's PDF (the reversed re-render once reversed). The caller has
 * checked the receipt is in the viewer's scope.
 */
export async function receiptPdfLink(
  ctx: DeliveryCtx,
  receiptId: string,
  disposition: 'inline' | 'attachment',
): Promise<{ url: string; expiresAt: string; fileName: string }> {
  const { fileId, row, snapshot } = await storedFile(ctx, receiptId)
  const fileName = fileNameOf({ snapshot, status: row.status })
  const link = await signDownload(ctx, fileId, {
    purpose: 'receipt_pdf',
    disposition,
    filename: fileName,
  })
  return { ...link, fileName }
}

/**
 * Email the receipt to the buyer again (scope checked by the caller). CONFLICT `receipt_held`,
 * `already_reversed`, `no_email`.
 */
export async function emailReceiptAgain(
  ctx: DeliveryCtx,
  mailer: Mailer,
  receiptId: string,
): Promise<{ emailed: boolean }> {
  const row = await receiptRow(ctx.db, ctx.organizationId, receiptId, false)
  if (neverIssued(row)) throw conflict('receipt_held', RECEIPT_HELD_MESSAGE)
  if (row.status === 'reversed') {
    throw conflict('already_reversed', 'This receipt was reversed, so it isn’t sent to the buyer.')
  }
  if (!(await buyerEmail(ctx.db, ctx.organizationId, row.contactId))) {
    throw conflict('no_email', 'The buyer has no email address. Add one, or share the receipt.')
  }
  return { emailed: (await sendReceipt(ctx, mailer, receiptId)) === 'sent' }
}
