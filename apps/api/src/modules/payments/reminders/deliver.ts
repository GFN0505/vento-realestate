import type { ReminderFacts, ReminderFailure } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { type EmailMessage, type Mailer, type SendResult, withSafeHeaders } from '@/email/mailer'
import { type ReminderEmailInput, reminderEmail } from '@/email/templates/reminder'
import { errorSummary } from '@/lib/error-summary'
import { logger } from '@/lib/logger'
import { brandFor, type ResolvedBrand } from '@/modules/branding/brand-for'
import { payUrlsOf } from './reminder-facts'

// Sending reminders that are already committed as `sending` (decision 0052): draw each email from
// what the reminder stored, send after the commit, then record how it went. A send that throws,
// times out or never reports back is `unknown` (a crash leaves it `sending`, and the next run marks
// it so), never sent again.

/** A committed reminder and what its email needs. */
export type Outgoing = {
  reminderId: string
  subscriptionId: string
  organizationId: string
  entityId: string
  sentOn: string
  facts: ReminderFacts
  buyerName: string
  buyerKind: 'individual' | 'company'
  /** The buyer's own email (read with the sale, never from input). */
  email: string
  organizationName: string
}

export type Delivered = { sent: number; failed: number; unknown: number }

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
  payUrl?: string,
): Promise<EmailMessage> {
  const brand = await reminderBrand(db, o, cache)
  const email = reminderEmail({
    facts: o.facts,
    buyerName: o.buyerName,
    buyerKind: o.buyerKind,
    organizationName: o.organizationName,
    sentOn: o.sentOn,
    brand,
    ...(payUrl && { payUrl }),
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

/** How long the provider has to answer before the batch is `unknown` (maybe sent). */
const SEND_TIMEOUT_MS = 60_000

type Outcome =
  | { status: 'sent' }
  | { status: 'unknown' }
  | { status: 'failed'; failure: ReminderFailure }

/**
 * What a send result means for the reminder. Only a failure the provider clearly reported before
 * accepting the message is `failed`, and only a transient one with the provider's status code is
 * retried; a send that threw, timed out or failed without an answer may have gone: `unknown`.
 */
function outcomeOf(result: SendResult | undefined): Outcome {
  if (!result) return { status: 'unknown' }
  if (result.status === 'sent') return { status: 'sent' }
  // Not allowed to send here (a staging allow-list): it didn't go, and isn't retried.
  if (result.status === 'skipped') return { status: 'failed', failure: 'skipped' }
  if (result.kind === 'transient' && result.code === undefined) return { status: 'unknown' }
  return { status: 'failed', failure: result.kind }
}

/** The provider's answers, or null when it threw or didn't answer in time (all `unknown`). */
async function sendBatch(
  mailer: Mailer,
  messages: readonly EmailMessage[],
): Promise<readonly SendResult[] | null> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), SEND_TIMEOUT_MS)
  })
  try {
    return await Promise.race([mailer.sendBatch(messages), timeout])
  } catch (error) {
    logger.error('Reminder send threw', { count: messages.length, ...errorSummary(error) })
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** Records every outcome in one statement; only rows still `sending` move. */
async function record(
  db: DbOrTx,
  outcomes: readonly { o: Pick<Outgoing, 'organizationId' | 'reminderId'>; out: Outcome }[],
): Promise<void> {
  if (outcomes.length === 0) return
  const values = outcomes.map(
    ({ o, out }) =>
      sql`(${o.organizationId}::uuid, ${o.reminderId}::uuid, ${out.status}::reminder_status, ${
        out.status === 'failed' ? out.failure : null
      }::text)`,
  )
  await db.execute(sql`update payment_reminders pr
    set status = v.status, failure = v.failure, updated_at = now()
    from (values ${sql.join(values, sql`, `)}) as v(organization_id, id, status, failure)
    where pr.organization_id = v.organization_id and pr.id = v.id and pr.status = 'sending'`)
}

/**
 * Sends the committed reminders and records each outcome (`sent`; `failed` with the mailer's
 * kind only; `unknown`). Never throws for a send: the reminder says how it went. A reminder whose
 * message can't be built is `failed` (`config`) and never left `sending`.
 */
export async function deliver(
  db: DbOrTx,
  mailer: Mailer,
  outgoing: readonly Outgoing[],
  cache: BrandCache,
): Promise<Delivered> {
  const tally: Delivered = { sent: 0, failed: 0, unknown: 0 }
  if (outgoing.length === 0) return tally
  const built: { o: Outgoing; message: EmailMessage }[] = []
  const outcomes: { o: Outgoing; out: Outcome }[] = []
  let urls = new Map<string, string>()
  try {
    urls = await payUrlsOf(db, outgoing)
  } catch (error) {
    // The card line is a convenience: without it the reminder still goes with the bank details.
    logger.error('Reminder pay links could not be read', errorSummary(error))
  }
  for (const o of outgoing) {
    try {
      built.push({ o, message: await reminderMessageFor(db, o, cache, urls.get(o.subscriptionId)) })
    } catch (error) {
      logger.error('Reminder message could not be built', {
        reminderId: o.reminderId,
        ...errorSummary(error),
      })
      outcomes.push({ o, out: { status: 'failed', failure: 'config' } })
    }
  }
  if (built.length) {
    const results = await sendBatch(
      mailer,
      built.map((b) => b.message),
    )
    for (const [i, b] of built.entries()) {
      const out = outcomeOf(results?.[i])
      if (out.status === 'failed') {
        logger.error('Reminder send failed', { reminderId: b.o.reminderId, kind: out.failure })
      }
      outcomes.push({ o: b.o, out })
    }
  }
  for (const { out } of outcomes) tally[out.status]++
  await record(db, outcomes)
  return tally
}
