import { and, eq, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { files, salesDocuments } from '@/db/schema'
import { loadLogo } from '@/documents/pdf/brand'
import { renderPdf } from '@/documents/pdf/render'
import { conflict, notFound } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { storeGenerated } from '@/modules/files/files.records'
import { LETTER_KINDS, type LetterKind, type ReadLetter } from './letter-kinds'

// A letter's PDF (slice 3 plan §2, §9, decision 0037), for every letter kind: drawn from its
// snapshot, stored once per version under the kind's file purpose, and read back for an email. A
// void letter gets a "VOID" re-render on its first download after voiding; the original stays.

export type LetterCtx = Pick<ServiceContext, 'db' | 'organizationId' | 'user' | 'storage'>

export type LetterRow = {
  id: string
  subscriptionId: string
  number: number
  version: number
  status: 'issued' | 'superseded' | 'void'
  fileId: string | null
  voidFileId: string | null
  snapshot: unknown
}

const letterColumns = {
  id: salesDocuments.id,
  subscriptionId: salesDocuments.subscriptionId,
  number: salesDocuments.number,
  version: salesDocuments.version,
  status: salesDocuments.status,
  fileId: salesDocuments.fileId,
  voidFileId: salesDocuments.voidFileId,
  snapshot: salesDocuments.snapshot,
}

/** "LO-0031-v2-void.pdf". */
export function fileNameOf(
  kind: LetterKind,
  l: Pick<LetterRow, 'number' | 'version' | 'status'>,
): string {
  const ref = LETTER_KINDS[kind].ref(l.number)
  return `${ref}${l.version > 1 ? `-v${l.version}` : ''}${l.status === 'void' ? '-void' : ''}.pdf`
}

function pdfFailed() {
  return conflict('pdf_failed', "We couldn't make the PDF. Try again.")
}

async function render(ctx: LetterCtx, tx: DbOrTx, letter: ReadLetter, isVoid: boolean) {
  const logo = await loadLogo(tx, ctx.storage, ctx.organizationId, letter.head.brand.logoFileId)
  return renderPdf(
    letter.document(
      logo
        ? {
            data: logo.bytes,
            format: logo.kind === 'png' ? 'png' : 'jpg',
            width: logo.width,
            height: logo.height,
          }
        : null,
      isVoid,
    ),
  )
}

async function letterRow(
  db: DbOrTx,
  ctx: LetterCtx,
  kind: LetterKind,
  letterId: string,
  lock: boolean,
) {
  const query = db
    .select(letterColumns)
    .from(salesDocuments)
    .where(
      and(
        eq(salesDocuments.organizationId, ctx.organizationId),
        eq(salesDocuments.id, letterId),
        eq(salesDocuments.kind, kind),
      ),
    )
  const [letter] = lock ? await query.for('update') : await query
  if (!letter) throw notFound()
  return letter
}

const fileOf = (letter: LetterRow) => (letter.status === 'void' ? letter.voidFileId : letter.fileId)

/**
 * The letter's stored file (the void re-render for a void letter), made when missing. The PDF is
 * drawn with no lock held (code review: rendering is the slow part); then, under the row's lock,
 * a file that appeared meanwhile wins and ours is dropped, else ours is stored and linked. The
 * upload stays under the lock: stored files are write-once, so a lost race must not leave one.
 * CONFLICT `pdf_failed` when it can't be drawn.
 */
export async function storedFile(
  ctx: LetterCtx,
  kind: LetterKind,
  letterId: string,
): Promise<{ fileId: string; letter: LetterRow }> {
  const seen = await letterRow(ctx.db, ctx, kind, letterId, false)
  const ready = fileOf(seen)
  if (ready) return { fileId: ready, letter: seen }
  const isVoid = seen.status === 'void'
  let bytes: Uint8Array
  try {
    // A snapshot that doesn't read is a failed render: never a 500, never its contents logged.
    const read = LETTER_KINDS[kind].read(seen.snapshot)
    if (!read) throw new TypeError('Letter snapshot does not match its schema')
    bytes = await render(ctx, ctx.db, read, isVoid)
  } catch (error) {
    logger.error('Letter PDF render failed', {
      organizationId: ctx.organizationId,
      letterId,
      error: error instanceof Error ? error.name : 'unknown',
    })
    throw pdfFailed()
  }
  return ctx.db.transaction(async (tx) => {
    const letter = await letterRow(tx, ctx, kind, letterId, true)
    const existing = fileOf(letter)
    // Someone else stored it first, or the letter was voided while we drew the live one.
    if (existing) return { fileId: existing, letter }
    if ((letter.status === 'void') !== isVoid) throw pdfFailed()
    const file = await storeGenerated(tx, ctx, {
      purpose: LETTER_KINDS[kind].filePurpose,
      bytes,
      contentType: 'application/pdf',
      name: fileNameOf(kind, letter),
    })
    await tx
      .update(salesDocuments)
      .set(
        isVoid
          ? { voidFileId: file.id, updatedAt: sql`now()` }
          : { fileId: file.id, updatedAt: sql`now()` },
      )
      .where(
        and(eq(salesDocuments.organizationId, ctx.organizationId), eq(salesDocuments.id, letterId)),
      )
    return { fileId: file.id, letter }
  })
}

/** The PDF's bytes for an email: rendered and stored first when missing. */
export async function letterBytes(
  ctx: LetterCtx,
  kind: LetterKind,
  letterId: string,
): Promise<{ bytes: Buffer; letter: LetterRow }> {
  const { fileId, letter } = await storedFile(ctx, kind, letterId)
  const [f] = await ctx.db
    .select({ objectKey: files.objectKey })
    .from(files)
    .where(and(eq(files.organizationId, ctx.organizationId), eq(files.id, fileId)))
  if (!f) throw pdfFailed()
  const chunks: Uint8Array[] = []
  for await (const chunk of await ctx.storage.readStream(f.objectKey)) chunks.push(chunk)
  return { bytes: Buffer.concat(chunks), letter }
}
