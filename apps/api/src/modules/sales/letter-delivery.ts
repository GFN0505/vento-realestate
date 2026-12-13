import {
  type emailLetterInput,
  type LetterOfOfferSnapshot,
  type letterLinkInput,
  letterOfOfferSnapshot,
  letterRef,
} from '@vento/shared'
import { and, desc, eq, sql } from 'drizzle-orm'
import { createElement } from 'react'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { contacts, files, salesDocuments, subscriptions } from '@/db/schema'
import { loadLogo } from '@/documents/pdf/brand'
import { LetterOfOfferDocument } from '@/documents/pdf/letter-of-offer'
import { renderPdf } from '@/documents/pdf/render'
import { type Mailer, withSafeHeaders } from '@/email/mailer'
import { letterOfOfferEmail } from '@/email/templates/letter-of-offer'
import { errorSummary } from '@/lib/error-summary'
import { conflict, notFound } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { recordAudit } from '@/modules/audit/audit.service'
import { signDownload, storeGenerated } from '@/modules/files/files.records'
import { subscriptionScope } from './subscription-access'

// The letter's PDF and email (slice 3 plan §2, §9, decision 0037): rendered right after the
// transaction that issued it (the email needs it), stored once per version under
// `letter_of_offer_pdf`, and signed on each download. A render failure leaves the letter issued
// without a file (the next download retries); an email failure never undoes the sale. A void
// letter gets a "VOID" re-render on its first download after voiding; the original stays.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'user' | 'storage'>

export type LetterDelivery = { number: string; emailed: 'sent' | 'failed' | 'skipped' | 'held' }

type LetterRow = {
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

const fileNameOf = (l: Pick<LetterRow, 'number' | 'version' | 'status'>) =>
  `${letterRef(l.number)}${l.version > 1 ? `-v${l.version}` : ''}${l.status === 'void' ? '-void' : ''}.pdf`

function pdfFailed() {
  return conflict('pdf_failed', "We couldn't make the PDF. Try again.")
}

async function render(ctx: Ctx, tx: DbOrTx, s: LetterOfOfferSnapshot, isVoid: boolean) {
  const logo = await loadLogo(tx, ctx.storage, ctx.organizationId, s.brand.logoFileId)
  return renderPdf(
    createElement(LetterOfOfferDocument, {
      snapshot: s,
      isVoid,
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

async function letterRow(db: DbOrTx, ctx: Ctx, letterId: string, lock: boolean) {
  const query = db
    .select(letterColumns)
    .from(salesDocuments)
    .where(
      and(eq(salesDocuments.organizationId, ctx.organizationId), eq(salesDocuments.id, letterId)),
    )
  const [letter] = lock ? await query.for('update') : await query
  if (!letter) throw notFound()
  return letter
}

/** A letter printed before the project's terms were set (plan §2): never goes to the buyer. */
export function hasPlaceholderTerms(snapshot: unknown): boolean {
  const s = letterOfOfferSnapshot.safeParse(snapshot)
  return !s.success || s.data.terms.isPlaceholder
}

function placeholderRefused() {
  return conflict(
    'terms_placeholder',
    "This letter has the placeholder terms. Set the project's letter terms, then issue the letter again.",
  )
}

const fileOf = (letter: LetterRow) => (letter.status === 'void' ? letter.voidFileId : letter.fileId)

/**
 * The letter's stored file (the void re-render for a void letter), made when missing. The PDF is
 * drawn with no lock held (code review: rendering is the slow part); then, under the row's lock,
 * a file that appeared meanwhile wins and ours is dropped, else ours is stored and linked. The
 * upload stays under the lock: stored files are write-once, so a lost race must not leave one.
 * CONFLICT `pdf_failed` when it can't be drawn.
 */
async function storedFile(
  ctx: Ctx,
  letterId: string,
): Promise<{ fileId: string; letter: LetterRow }> {
  const seen = await letterRow(ctx.db, ctx, letterId, false)
  const ready = fileOf(seen)
  if (ready) return { fileId: ready, letter: seen }
  const isVoid = seen.status === 'void'
  let bytes: Uint8Array
  try {
    // A snapshot that doesn't read is a failed render: never a 500, never its contents logged.
    const s = letterOfOfferSnapshot.safeParse(seen.snapshot)
    if (!s.success) throw new TypeError('Letter snapshot does not match its schema')
    bytes = await render(ctx, ctx.db, s.data, isVoid)
  } catch (error) {
    logger.error('Letter PDF render failed', {
      organizationId: ctx.organizationId,
      letterId,
      error: error instanceof Error ? error.name : 'unknown',
    })
    throw pdfFailed()
  }
  return ctx.db.transaction(async (tx) => {
    const letter = await letterRow(tx, ctx, letterId, true)
    const existing = fileOf(letter)
    // Someone else stored it first, or the letter was voided while we drew the live one.
    if (existing) return { fileId: existing, letter }
    if ((letter.status === 'void') !== isVoid) throw pdfFailed()
    const file = await storeGenerated(tx, ctx, {
      purpose: 'letter_of_offer_pdf',
      bytes,
      contentType: 'application/pdf',
      name: fileNameOf(letter),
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
async function letterBytes(ctx: Ctx, letterId: string) {
  const { fileId, letter } = await storedFile(ctx, letterId)
  const [f] = await ctx.db
    .select({ objectKey: files.objectKey })
    .from(files)
    .where(and(eq(files.organizationId, ctx.organizationId), eq(files.id, fileId)))
  if (!f) throw pdfFailed()
  const chunks: Uint8Array[] = []
  for await (const chunk of await ctx.storage.readStream(f.objectKey)) chunks.push(chunk)
  return { bytes: Buffer.concat(chunks), letter }
}

/** The buyer's email, or null. Only the buyer of this subscription: never anyone else. */
async function buyerEmailOf(db: DbOrTx, organizationId: string, subscriptionId: string) {
  const [row] = await db
    .select({ email: contacts.email })
    .from(subscriptions)
    .innerJoin(
      contacts,
      and(
        eq(contacts.organizationId, subscriptions.organizationId),
        eq(contacts.id, subscriptions.contactId),
      ),
    )
    .where(
      and(eq(subscriptions.organizationId, organizationId), eq(subscriptions.id, subscriptionId)),
    )
  return row?.email ?? null
}

/** Sends the letter to the buyer; 'sent', 'failed' or 'skipped' (no email). Never throws. */
async function sendLetter(
  ctx: Ctx,
  mailer: Mailer,
  letterId: string,
): Promise<LetterDelivery['emailed']> {
  try {
    const { bytes, letter } = await letterBytes(ctx, letterId)
    if (hasPlaceholderTerms(letter.snapshot)) return 'held'
    const to = await buyerEmailOf(ctx.db, ctx.organizationId, letter.subscriptionId)
    if (!to) return 'skipped'
    const s = letterOfOfferSnapshot.parse(letter.snapshot)
    const email = letterOfOfferEmail(s)
    const replyTo = s.brand.contact?.email
    // Header values are one line here too (the transport also checks): names are user text.
    const result = await mailer.send(
      withSafeHeaders({
        to: to.toLowerCase(),
        ...email,
        tag: 'sales_letter',
        fromName: s.company.name,
        // Decision 0045: replies reach the developer, never a Vento box.
        ...(replyTo && { replyTo: { name: s.company.name, email: replyTo } }),
        attachments: [{ name: fileNameOf(letter), contentType: 'application/pdf', content: bytes }],
      }),
    )
    if (result.status !== 'sent') return result.status === 'skipped' ? 'skipped' : 'failed'
    await recordAudit(ctx.db, {
      organizationId: ctx.organizationId,
      action: 'sales.document.emailed',
      actor: actorOf(ctx),
      target: { type: 'sales_document', id: letter.id, label: letterRef(letter.number) },
      metadata: { subscriptionId: letter.subscriptionId, version: letter.version },
    })
    return 'sent'
  } catch (error) {
    logger.error('Letter email failed', {
      organizationId: ctx.organizationId,
      letterId,
      ...errorSummary(error),
    })
    return 'failed'
  }
}

/**
 * After the create (or extend) committed: render the letter, then email it when asked. A failure
 * of either is reported, never thrown: the sale stands.
 */
export async function deliverLetter(
  ctx: Ctx,
  mailer: Mailer,
  core: { letterId: string; emailLetter: boolean },
): Promise<LetterDelivery> {
  const [letter] = await ctx.db
    .select({ number: salesDocuments.number })
    .from(salesDocuments)
    .where(
      and(
        eq(salesDocuments.organizationId, ctx.organizationId),
        eq(salesDocuments.id, core.letterId),
      ),
    )
  const number = letterRef(letter?.number ?? 0)
  if (!core.emailLetter) {
    try {
      await storedFile(ctx, core.letterId)
    } catch (error) {
      // The next download retries.
      logger.warn('Letter PDF not rendered after commit', {
        organizationId: ctx.organizationId,
        letterId: core.letterId,
        ...errorSummary(error),
      })
    }
    return { number, emailed: 'skipped' }
  }
  return { number, emailed: await sendLetter(ctx, mailer, core.letterId) }
}

/** The subscription's letter: a given version, else the latest. NOT_FOUND outside scope. */
async function letterOf(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  subscriptionId: string,
  version?: number,
): Promise<{ id: string; status: LetterRow['status']; snapshot: unknown }> {
  const [row] = await db
    .select({
      id: salesDocuments.id,
      status: salesDocuments.status,
      snapshot: salesDocuments.snapshot,
    })
    .from(salesDocuments)
    .innerJoin(
      subscriptions,
      and(
        eq(subscriptions.organizationId, salesDocuments.organizationId),
        eq(subscriptions.id, salesDocuments.subscriptionId),
      ),
    )
    .where(
      and(
        subscriptionScope(ctx),
        eq(salesDocuments.subscriptionId, subscriptionId),
        eq(salesDocuments.kind, 'letter_of_offer'),
        version ? eq(salesDocuments.version, version) : undefined,
      ),
    )
    .orderBy(desc(salesDocuments.version))
    .limit(1)
  if (!row) throw notFound()
  return row
}

/**
 * A 5-minute link to the letter's PDF (sales.view), made on the first call. Staff can always read
 * it; `share` (for the buyer) is refused with `terms_placeholder` while it has the placeholder terms.
 */
export async function letterLink(
  ctx: ServiceContext,
  input: z.output<typeof letterLinkInput>,
): Promise<{ url: string; expiresAt: string; fileName: string }> {
  const target = await letterOf(ctx.db, ctx, input.id, input.version)
  if (input.share && hasPlaceholderTerms(target.snapshot)) throw placeholderRefused()
  const { fileId, letter } = await storedFile(ctx, target.id)
  const fileName = fileNameOf(letter)
  const link = await signDownload(ctx, fileId, {
    purpose: 'letter_of_offer_pdf',
    disposition: input.disposition,
    filename: fileName,
  })
  return { ...link, fileName }
}

/**
 * Email the current letter to the buyer again (sales.create). CONFLICT `no_email`, `letter_void`,
 * `terms_placeholder`.
 */
export async function emailLetter(
  ctx: ServiceContext,
  input: z.output<typeof emailLetterInput>,
  mailer: Mailer,
): Promise<{ emailed: boolean }> {
  const target = await letterOf(ctx.db, ctx, input.id)
  if (target.status === 'void') {
    throw conflict(
      'letter_void',
      'This letter is void: the offer lapsed. Start a new subscription.',
    )
  }
  if (hasPlaceholderTerms(target.snapshot)) throw placeholderRefused()
  if (!(await buyerEmailOf(ctx.db, ctx.organizationId, input.id))) {
    throw conflict('no_email', 'The buyer has no email address. Add one, or share the letter.')
  }
  return { emailed: (await sendLetter(ctx, mailer, target.id)) === 'sent' }
}
