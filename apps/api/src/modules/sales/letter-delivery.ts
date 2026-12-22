import type { emailLetterInput, letterLinkInput } from '@vento/shared'
import { and, desc, eq } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { contacts, salesDocuments, subscriptions } from '@/db/schema'
import { type Mailer, withSafeHeaders } from '@/email/mailer'
import { errorSummary } from '@/lib/error-summary'
import { conflict, notFound } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { recordAudit } from '@/modules/audit/audit.service'
import { signDownload } from '@/modules/files/files.records'
import { fileNameOf, type LetterCtx, type LetterRow, letterBytes, storedFile } from './letter-files'
import { LETTER_KINDS, type LetterKind } from './letter-kinds'
import { subscriptionScope } from './subscription-access'

// A letter to the buyer, for every letter kind (slice 3 plan §2, §9, decision 0037): rendered
// right after the transaction that issued it (the email needs it) and signed on each download
// (letter-files.ts). A render failure leaves the letter issued without a file (the next download
// retries); an email failure never undoes the sale.

type Ctx = LetterCtx

export type LetterDelivery = { number: string; emailed: 'sent' | 'failed' | 'skipped' | 'held' }

/** A letter printed before the project's terms were set (plan §2): never goes to the buyer. */
export function hasPlaceholderTerms(kind: LetterKind, snapshot: unknown): boolean {
  const read = LETTER_KINDS[kind].read(snapshot)
  return !read || read.head.terms.isPlaceholder
}

function placeholderRefused() {
  return conflict(
    'terms_placeholder',
    "This letter has the placeholder terms. Set the project's letter terms, then issue the letter again.",
  )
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
  kind: LetterKind,
  letterId: string,
): Promise<LetterDelivery['emailed']> {
  try {
    const { bytes, letter } = await letterBytes(ctx, kind, letterId)
    const read = LETTER_KINDS[kind].read(letter.snapshot)
    // As hasPlaceholderTerms: one that doesn't read is held too.
    if (!read || read.head.terms.isPlaceholder) return 'held'
    const to = await buyerEmailOf(ctx.db, ctx.organizationId, letter.subscriptionId)
    if (!to) return 'skipped'
    const s = read.head
    const email = read.email()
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
        attachments: [
          { name: fileNameOf(kind, letter), contentType: 'application/pdf', content: bytes },
        ],
      }),
    )
    if (result.status !== 'sent') return result.status === 'skipped' ? 'skipped' : 'failed'
    await recordAudit(ctx.db, {
      organizationId: ctx.organizationId,
      action: 'sales.document.emailed',
      actor: actorOf(ctx),
      target: {
        type: 'sales_document',
        id: letter.id,
        label: LETTER_KINDS[kind].ref(letter.number),
      },
      metadata: { subscriptionId: letter.subscriptionId, kind, version: letter.version },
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
  kind: LetterKind,
  core: { letterId: string; emailLetter: boolean },
): Promise<LetterDelivery> {
  const [letter] = await ctx.db
    .select({ number: salesDocuments.number })
    .from(salesDocuments)
    .where(
      and(
        eq(salesDocuments.organizationId, ctx.organizationId),
        eq(salesDocuments.id, core.letterId),
        eq(salesDocuments.kind, kind),
      ),
    )
  // The caller's transaction just issued it: missing means the id or kind is wrong, not a race.
  if (!letter) {
    logger.error('Letter to deliver not found', {
      organizationId: ctx.organizationId,
      letterId: core.letterId,
      kind,
    })
    throw notFound()
  }
  const number = LETTER_KINDS[kind].ref(letter.number)
  if (!core.emailLetter) {
    try {
      await storedFile(ctx, kind, core.letterId)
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
  return { number, emailed: await sendLetter(ctx, mailer, kind, core.letterId) }
}

/** The subscription's letter of `kind`: a given version, else the latest. NOT_FOUND outside scope. */
async function letterOf(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  kind: LetterKind,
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
        eq(salesDocuments.kind, kind),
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
  input: z.output<typeof letterLinkInput> & { kind: LetterKind },
): Promise<{ url: string; expiresAt: string; fileName: string }> {
  const { kind } = input
  const target = await letterOf(ctx.db, ctx, kind, input.id, input.version)
  if (input.share && hasPlaceholderTerms(kind, target.snapshot)) throw placeholderRefused()
  const { fileId, letter } = await storedFile(ctx, kind, target.id)
  const fileName = fileNameOf(kind, letter)
  const link = await signDownload(ctx, fileId, {
    purpose: LETTER_KINDS[kind].filePurpose,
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
  input: z.output<typeof emailLetterInput> & { kind: LetterKind },
  mailer: Mailer,
): Promise<{ emailed: boolean }> {
  const { kind } = input
  const target = await letterOf(ctx.db, ctx, kind, input.id)
  if (target.status === 'void') throw conflict('letter_void', LETTER_KINDS[kind].voidRefusal)
  if (hasPlaceholderTerms(kind, target.snapshot)) throw placeholderRefused()
  if (!(await buyerEmailOf(ctx.db, ctx.organizationId, input.id))) {
    throw conflict('no_email', 'The buyer has no email address. Add one, or share the letter.')
  }
  return { emailed: (await sendLetter(ctx, mailer, kind, target.id)) === 'sent' }
}
