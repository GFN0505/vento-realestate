import type { ReminderFacts, ReminderFailure } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { paymentReminders } from '@/db/schema'
import {
  type EmailMessage,
  type Mailer,
  type SendResult,
  sendAll,
  withSafeHeaders,
} from '@/email/mailer'
import { type ReminderEmailInput, reminderEmail } from '@/email/templates/reminder'
import { brandFor, type ResolvedBrand } from '@/modules/branding/brand-for'

// Sending reminders that are already committed as `sending` (decision 0052): draw each email from
// what the reminder stored, send after the commit, then record how it went. A send that never
// reports back stays `sending` and the next run marks it `unknown`, never sending it again.

/** A committed reminder and what its email needs. */
export type Outgoing = {
  reminderId: string
  subscriptionId: string
  organizationId: string
  entityId: string
  sentOn: string
  facts: ReminderFacts
  buyerName: string
  /** The buyer's own email (read with the sale, never from input). */
  email: string
  organizationName: string
}

export type Delivered = { sent: number; failed: number }

/** Brands per company, read once per run or request. */
export type BrandCache = Map<string, ResolvedBrand>

async function brandOf(
  db: DbOrTx,
  o: Pick<Outgoing, 'organizationId' | 'entityId'>,
  cache: BrandCache,
): Promise<ResolvedBrand> {
  const key = `${o.organizationId}:${o.entityId}`
  const known = cache.get(key)
  if (known) return known
  const brand = await brandFor(db, o.organizationId, o.entityId)
  cache.set(key, brand)
  return brand
}

/** What `reminderEmail` needs of the company's brand (its contact decides the reply-to). */
export async function reminderBrand(
  db: DbOrTx,
  o: Pick<Outgoing, 'organizationId' | 'entityId'>,
  cache: BrandCache,
): Promise<ReminderEmailInput['brand']> {
  const brand = await brandOf(db, o, cache)
  const c = brand.contact
  return {
    primary: brand.colours.primary,
    onPrimary: brand.colours.onPrimary,
    contact: c ? { phone: c.phone, email: c.email, address: c.address } : null,
  }
}

/** The email for one committed reminder: to the buyer only, from the company's name. */
export async function reminderMessageFor(
  db: DbOrTx,
  o: Outgoing,
  cache: BrandCache,
): Promise<EmailMessage> {
  const brand = await reminderBrand(db, o, cache)
  const email = reminderEmail({
    facts: o.facts,
    buyerName: o.buyerName,
    organizationName: o.organizationName,
    sentOn: o.sentOn,
    brand,
  })
  const replyTo = brand.contact?.email
  // Names and subjects hold people's text: every header is made one line (header injection).
  return withSafeHeaders({
    to: o.email.toLowerCase(),
    ...email,
    tag: 'reminder',
    fromName: o.facts.companyName,
    // Decision 0045: replies reach the developer, never a Vento Real Estate box.
    ...(replyTo && { replyTo: { name: o.facts.companyName, email: replyTo } }),
  })
}

function outcomeOf(
  result: SendResult,
): { status: 'sent' } | { status: 'failed'; failure: ReminderFailure } {
  if (result.status === 'sent') return { status: 'sent' }
  // Not allowed to send here (a staging allow-list): it didn't go, and isn't retried.
  if (result.status === 'skipped') return { status: 'failed', failure: 'skipped' }
  return { status: 'failed', failure: result.kind }
}

/**
 * Sends the committed reminders and records each outcome (`sent`, or `failed` with the mailer's
 * kind only). Never throws for a failed send: the reminder says so.
 */
export async function deliver(
  db: DbOrTx,
  mailer: Mailer,
  outgoing: readonly Outgoing[],
  cache: BrandCache,
): Promise<Delivered> {
  if (outgoing.length === 0) return { sent: 0, failed: 0 }
  const messages: EmailMessage[] = []
  for (const o of outgoing) messages.push(await reminderMessageFor(db, o, cache))
  const results = await sendAll(mailer, messages)
  let sent = 0
  let failed = 0
  for (const [i, o] of outgoing.entries()) {
    const out = outcomeOf(results[i] ?? { status: 'failed', kind: 'transient' })
    if (out.status === 'sent') sent++
    else failed++
    await db
      .update(paymentReminders)
      .set({
        status: out.status,
        failure: out.status === 'failed' ? out.failure : null,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(paymentReminders.organizationId, o.organizationId),
          eq(paymentReminders.id, o.reminderId),
          eq(paymentReminders.status, 'sending'),
        ),
      )
  }
  return { sent, failed }
}
