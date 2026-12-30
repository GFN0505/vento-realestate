import {
  CREDIT_NOTE_EMAILS_PER_DAY,
  type CreditNoteSnapshot,
  creditNoteRef,
  type EmailCreditNotesInput,
  type EmailCreditNotesOutput,
  emailCreditNotesNotice,
  type NigerianState,
  remittanceReversedEmailMessage,
  tooManyEmailsMessage,
  whtAuthorityLabel,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import type { Mailer } from '@/email/mailer'
import { withSafeHeaders } from '@/email/mailer'
import { whtCreditNoteEmail } from '@/email/templates/wht-credit-note'
import { errorSummary } from '@/lib/error-summary'
import { conflict, notFound } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { recordAudit } from '@/modules/audit/audit.service'
import { availabilityForOrganization } from '@/platform/snapshot'
import type { Storage } from '@/storage'
import { CREDIT_NOTE_TARGET } from './approvals-keys'
import { storedBytes, storedCreditNotePdf } from './credit-note-delivery'
import { remittanceLive, taxCompany } from './scope'

// Emailing credit notes (Finance slice 10 plan §5; decision 0064: the record is the queue).
// `taxes.emailCreditNotes` only marks notes `queued`; the drain sends them after commit, one
// email per vendor and remittance with their notes attached (10 a message at most), and the
// 5-minute cron (`finance credit-notes-send`) sends whatever a drain left. A claim marks a note
// `queued` with a 10-minute lease in `email_next_at`, and the lease is the fence: the drain renews
// it right before each send and sends only the notes it still holds, and every mark afterwards
// (sent, failed, no email) lands only while the note holds the same lease. So a drain whose lease
// ran out, or a note Email again re-queued, never sends or records twice. An interrupted drain's
// notes are picked up again once its lease runs out. Right before the mailer is called the notes
// it carries are marked `email_sending_at` (one statement, under the lease), and every mark clears
// it: that, not the lease, is "being sent" to a reversal (0086), which tells those vendors. A failure backs off 1, 5, 30 and 120
// minutes; the fifth stays `failed` until a person emails it again.

/** Notes claimed by one drain batch. */
export const DRAIN_BATCH = 50
/** Attachments in one email; a vendor with more gets several. */
export const ATTACHMENTS_PER_EMAIL = 10
/** How long a claimed note is held by the drain that claimed it. */
const LEASE = sql.raw(`interval '10 minutes'`)
/** Minutes before the next try after the 1st, 2nd, 3rd and 4th failure; the 5th stops. */
const BACKOFF_MINUTES = [1, 5, 30, 120] as const
export const MAX_EMAIL_ATTEMPTS = BACKOFF_MINUTES.length + 1

/** Midnight in Lagos today, for "3 times today". */
const LAGOS_TODAY = sql.raw(
  `(date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos')`,
)

type NoteState = {
  id: string
  number: number
  email_status: 'not_sent' | 'queued' | 'sent' | 'no_email' | 'failed'
  has_email: boolean
  vendor_id: string
}

/**
 * `taxes.emailCreditNotes` (finance.create). Under the remittance's row (FOR SHARE) and its notes
 * (FOR UPDATE): every note not yet sent, or the `ids` given (Email again, sent ones included),
 * becomes `queued`, or `no_email` when its vendor has no email address. NOT_FOUND for another
 * organization's remittance, a company out of scope or an id not on this remittance. CONFLICT
 * `too_many_emails` for a given note already emailed 3 times today.
 */
export async function emailCreditNotes(
  ctx: ServiceContext,
  input: EmailCreditNotesInput,
): Promise<EmailCreditNotesOutput> {
  const org = ctx.organizationId
  return ctx.db.transaction(async (tx) => {
    // FOR SHARE: a reversal locks the remittance FOR UPDATE first, so the two queue on it.
    const head = await tx.execute<{
      entity_id: string
      period_month: string
      authority: 'nrs' | 'state'
      authority_state: NigerianState | null
    }>(sql`
      select r.entity_id, r.period_month::text, r.authority::text as authority, r.authority_state
      from wht_remittances r
      where r.organization_id = ${org} and r.id = ${input.remittanceId} for share`)
    const h = head.rows[0]
    if (!h) throw notFound()
    await taxCompany(tx, ctx, h.entity_id, { write: false })
    // Decision 0086: a reversed remittance's notes are cancelled and never emailed again. Read in
    // a statement of its own, after the lock: a reversal that held it has committed by now.
    const reversed = await tx.execute(sql`
      select 1 from wht_remittances r
      where r.organization_id = ${org} and r.id = ${input.remittanceId}
        and not ${remittanceLive('r')}`)
    if (reversed.rows.length > 0) {
      throw conflict(
        'remittance_reversed',
        remittanceReversedEmailMessage(
          h.period_month,
          whtAuthorityLabel(h.authority, h.authority_state),
        ),
      )
    }
    const picked = input.ids ? [...new Set(input.ids)] : null
    const only = picked ? sql`and n.id = any(${sql.param(picked)}::uuid[])` : sql``
    const { rows } = await tx.execute<NoteState>(sql`
      select n.id, n.number, n.email_status, n.vendor_id,
        nullif(trim(c.email), '') is not null as has_email
      from wht_credit_notes n
      join contacts c on c.organization_id = n.organization_id and c.id = n.vendor_id
      where n.organization_id = ${org} and n.remittance_id = ${input.remittanceId} ${only}
      order by n.number
      for update of n`)
    if (picked && rows.length !== picked.length) throw notFound()
    // Counted after the lock, in a statement of its own: a send recorded while this waited for
    // the note is in its snapshot (read committed), so a 4th email in a day can't slip through.
    const today = await sentToday(
      tx,
      org,
      rows.map((n) => n.id),
    )
    const queue: string[] = []
    const noEmail: string[] = []
    const noEmailVendors = new Set<string>()
    let queued = 0
    let alreadySent = 0
    for (const n of rows) {
      if (n.email_status === 'queued') {
        queued++
        continue
      }
      const atLimit = (today.get(n.id) ?? 0) >= CREDIT_NOTE_EMAILS_PER_DAY
      if (picked && atLimit) {
        throw conflict('too_many_emails', tooManyEmailsMessage(creditNoteRef(n.number)))
      }
      if (!picked && (n.email_status === 'sent' || atLimit)) {
        alreadySent++
        continue
      }
      if (n.has_email) queue.push(n.id)
      else {
        noEmail.push(n.id)
        noEmailVendors.add(n.vendor_id)
      }
    }
    if (queue.length) {
      await tx.execute(sql`
        update wht_credit_notes set email_status = 'queued', email_next_at = now(),
          email_attempts = 0, emailed_at = null, email_requested_by_user_id = ${ctx.user.id},
          updated_at = now()
        where organization_id = ${org} and id = any(${sql.param(queue)}::uuid[])`)
    }
    if (noEmail.length) {
      await tx.execute(sql`
        update wht_credit_notes set email_status = 'no_email', email_next_at = null,
          emailed_at = null, updated_at = now()
        where organization_id = ${org} and id = any(${sql.param(noEmail)}::uuid[])`)
    }
    const counts = { queued: queued + queue.length, noEmail: noEmail.length, alreadySent }
    const notice = emailCreditNotesNotice({ ...counts, noEmailVendors: noEmailVendors.size })
    return { ...counts, notice }
  })
}

/** Each note's `emailed` audit events since Lagos midnight. */
async function sentToday(tx: DbOrTx, org: string, ids: readonly string[]) {
  if (!ids.length) return new Map<string, number>()
  const { rows } = await tx.execute<{ id: string; n: number }>(sql`
    select a.target_id as id, count(*)::int as n from audit_events a
    where a.organization_id = ${org} and a.target_type = ${CREDIT_NOTE_TARGET}
      and a.target_id = any(${sql.param([...ids])}::uuid[])
      and a.action = 'finance.wht_credit_note.emailed' and a.created_at >= ${LAGOS_TODAY}
    group by a.target_id`)
  return new Map(rows.map((r) => [r.id, r.n]))
}

// ---- The drain -------------------------------------------------------------------------------

export type DrainDeps = { db: DbOrTx; storage: Storage; mailer: Mailer }

export type DrainTally = {
  /** Notes sent, and the emails that carried them. */
  sent: number
  emails: number
  failed: number
  noEmail: number
  /** Organizations with notes due but without `finance.tax` now: left queued. */
  skippedOrganizations: number
}

const emptyTally = (): DrainTally => ({
  sent: 0,
  emails: 0,
  failed: 0,
  noEmail: 0,
  skippedOrganizations: 0,
})

type Claimed = {
  id: string
  number: number
  entity_id: string
  remittance_id: string
  vendor_id: string
  email_attempts: number
  snapshot: unknown
  requested_by: string | null
  /** The lease this drain holds the note by: `email_next_at` as exact text. */
  lease: string
}

/**
 * Claims up to 50 due notes of one organization (and remittance), in a short transaction: each
 * becomes `queued` with a 10-minute lease, which every later write of this drain checks.
 */
async function claim(
  db: DbOrTx,
  organizationId: string,
  remittanceId: string | null,
): Promise<Claimed[]> {
  const of = remittanceId ? sql`and n.remittance_id = ${remittanceId}` : sql``
  return db.transaction(async (tx) => {
    const { rows } = await tx.execute<Claimed>(sql`
      with due as (
        select n.id from wht_credit_notes n
        where n.email_status in ('queued', 'failed') and n.email_next_at <= now()
          and n.organization_id = ${organizationId} ${of}
          and not exists (select 1 from wht_remittance_reversals v
            where v.organization_id = n.organization_id and v.remittance_id = n.remittance_id)
        order by n.email_next_at, n.id
        limit ${DRAIN_BATCH}
        for update skip locked)
      update wht_credit_notes n set email_status = 'queued', email_sending_at = null,
        email_next_at = now() + ${LEASE}, updated_at = now()
      from due, wht_remittances r
      where n.id = due.id and r.organization_id = n.organization_id and r.id = n.remittance_id
      returning n.id, n.number, n.entity_id, n.remittance_id, n.vendor_id, n.email_attempts,
        n.snapshot, coalesce(n.email_requested_by_user_id, r.recorded_by_user_id) as requested_by,
        n.email_next_at::text as lease`)
    return rows
  })
}

/** Only rows this drain still holds: queued, under the lease it claimed or renewed. */
const held = (org: string, ids: readonly string[], lease: string) => sql`
  organization_id = ${org} and id = any(${sql.param([...ids])}::uuid[])
    and email_status = 'queued' and email_next_at = ${lease}::timestamptz`

/**
 * Renews the lease on `notes` right before a send, from one clock reading: returns the ids still
 * held (the others were taken by another drain, or re-queued) and the new lease.
 */
async function renew(db: DbOrTx, org: string, ids: readonly string[], lease: string) {
  const { rows } = await db.execute<{ id: string; lease: string }>(sql`
    update wht_credit_notes
    set email_next_at = (select clock_timestamp() + ${LEASE}), updated_at = now()
    where ${held(org, ids, lease)}
    returning id, email_next_at::text as lease`)
  return { ids: new Set(rows.map((r) => r.id)), lease: rows[0]?.lease ?? lease }
}

/**
 * Marks the notes of one email as being sent, under the lease, from the clock now (not the
 * transaction's start): returns the ids still held. Only these are sent.
 */
async function markSending(db: DbOrTx, org: string, ids: readonly string[], lease: string) {
  const { rows } = await db.execute<{ id: string }>(sql`
    update wht_credit_notes set email_sending_at = clock_timestamp(), updated_at = now()
    where ${held(org, ids, lease)}
    returning id`)
  return new Set(rows.map((r) => r.id))
}

type Person = { id: string; name: string }

async function peopleOf(db: DbOrTx, ids: readonly string[]): Promise<Map<string, Person>> {
  if (!ids.length) return new Map()
  const { rows } = await db.execute<Person>(sql`
    select id, name from users where id = any(${sql.param([...ids])}::uuid[])`)
  return new Map(rows.map((p) => [p.id, p]))
}

async function vendorEmails(db: DbOrTx, org: string, ids: readonly string[]) {
  const { rows } = await db.execute<{ id: string; email: string | null }>(sql`
    select id, nullif(trim(email), '') as email from contacts
    where organization_id = ${org} and id = any(${sql.param([...ids])}::uuid[])`)
  return new Map(rows.map((r) => [r.id, r.email]))
}

async function markNoEmail(db: DbOrTx, org: string, ids: readonly string[], lease: string) {
  const { rows } = await db.execute<{ id: string }>(sql`
    update wht_credit_notes set email_status = 'no_email', email_next_at = null,
      email_sending_at = null, updated_at = now()
    where ${held(org, ids, lease)}
    returning id`)
  return rows.length
}

async function markFailed(db: DbOrTx, org: string, notes: readonly Claimed[], lease: string) {
  let marked = 0
  for (const attempts of new Set(notes.map((n) => n.email_attempts))) {
    const ids = notes.filter((n) => n.email_attempts === attempts).map((n) => n.id)
    const after = Math.min(attempts + 1, MAX_EMAIL_ATTEMPTS)
    const wait = BACKOFF_MINUTES[after - 1]
    const next = wait === undefined ? sql`null` : sql`now() + make_interval(mins => ${wait})`
    const { rows } = await db.execute<{ id: string }>(sql`
      update wht_credit_notes set email_status = 'failed', email_attempts = ${after},
        email_next_at = ${next}, email_sending_at = null, updated_at = now()
      where ${held(org, ids, lease)}
      returning id`)
    marked += rows.length
  }
  return marked
}

/**
 * Marks the notes sent and audits each one the update returned: only those this drain held. A
 * note whose remittance was reversed while its email was out is no longer held (the reversal
 * stopped it, and told its vendor), but it did go: its `emailed` event is still recorded, so the
 * trail shows the vendor got it.
 */
async function markSent(
  db: DbOrTx,
  org: string,
  notes: readonly { note: Claimed; snapshot: CreditNoteSnapshot }[],
  lease: string,
  actor: Person,
) {
  return db.transaction(async (tx) => {
    // In id order, as a reversal locks a remittance's notes: the two never deadlock.
    await tx.execute(sql`
      select 1 from wht_credit_notes
      where organization_id = ${org} and id = any(${sql.param(notes.map((n) => n.note.id))}::uuid[])
      order by id
      for update`)
    const { rows } = await tx.execute<{ id: string }>(sql`
      update wht_credit_notes set email_status = 'sent', emailed_at = now(),
        email_next_at = null, email_attempts = 0, email_sending_at = null, updated_at = now()
      where ${held(
        org,
        notes.map((n) => n.note.id),
        lease,
      )}
      returning id`)
    const marked = new Set(rows.map((r) => r.id))
    // Read after the update, in a statement of its own: a reversal it waited for is visible.
    const cancelled = await reversedOf(
      tx,
      org,
      notes.filter((n) => !marked.has(n.note.id)).map((n) => n.note.id),
    )
    for (const { note, snapshot } of notes) {
      const late = cancelled.has(note.id)
      if (!marked.has(note.id) && !late) continue
      await recordAudit(tx, {
        organizationId: org,
        action: 'finance.wht_credit_note.emailed',
        actor: { userId: actor.id, name: actor.name },
        target: { type: CREDIT_NOTE_TARGET, id: note.id, label: snapshot.number },
        metadata: {
          entityId: note.entity_id,
          remittanceId: note.remittance_id,
          vendorId: note.vendor_id,
          ...(late && { afterReversal: true }),
        },
      })
    }
    return marked.size + cancelled.size
  })
}

/** Of `ids`, the notes whose remittance has been reversed. */
async function reversedOf(tx: DbOrTx, org: string, ids: readonly string[]) {
  if (!ids.length) return new Set<string>()
  const { rows } = await tx.execute<{ id: string }>(sql`
    select n.id from wht_credit_notes n
    where n.organization_id = ${org} and n.id = any(${sql.param([...ids])}::uuid[])
      and exists (select 1 from wht_remittance_reversals v
        where v.organization_id = n.organization_id and v.remittance_id = n.remittance_id)`)
  return new Set(rows.map((r) => r.id))
}

type Ready = { note: Claimed; snapshot: CreditNoteSnapshot; bytes: Buffer; name: string }

/** One email of notes this drain holds under `lease` (just renewed); marks them after. */
async function sendPart(
  deps: DrainDeps,
  org: string,
  to: string,
  part: readonly Ready[],
  lease: string,
  actor: Person,
  tally: DrainTally,
) {
  const first = part[0]
  if (!first) return
  const s = first.snapshot
  const replyTo = s.brand.contact?.email
  let ok = false
  try {
    const result = await deps.mailer.send(
      withSafeHeaders({
        to: to.toLowerCase(),
        ...whtCreditNoteEmail(part.map((p) => p.snapshot)),
        tag: 'wht_credit_note',
        fromName: s.company.name,
        // Decision 0045: replies reach the developer, never a Vento box.
        ...(replyTo && { replyTo: { name: s.company.name, email: replyTo } }),
        attachments: part.map((p) => ({
          name: p.name,
          contentType: 'application/pdf',
          content: p.bytes,
        })),
      }),
    )
    ok = result.status === 'sent'
    if (!ok) logger.warn('WHT credit note email not sent', { organizationId: org, ...result })
  } catch (error) {
    logger.error('WHT credit note email threw', { organizationId: org, ...errorSummary(error) })
  }
  if (ok) {
    tally.sent += await markSent(deps.db, org, part, lease, actor)
    tally.emails++
  } else {
    tally.failed += await markFailed(
      deps.db,
      org,
      part.map((p) => p.note),
      lease,
    )
  }
}

/**
 * One vendor's notes of one remittance, in up to 10 an email. Before each email the lease is
 * renewed on every note still to send (one clock reading, so they keep one lease), and only the
 * notes that come back are sent. Never throws for a send.
 */
async function sendGroup(
  deps: DrainDeps,
  org: string,
  to: string,
  group: readonly Claimed[],
  actor: Person,
  tally: DrainTally,
) {
  const ready: Ready[] = []
  const unready: Claimed[] = []
  const ctx = { db: deps.db, storage: deps.storage, organizationId: org, user: actor }
  let lease = group[0]?.lease ?? ''
  for (const note of group) {
    try {
      const pdf = await storedCreditNotePdf(ctx, note.id)
      ready.push({ note, ...pdf, bytes: await storedBytes(ctx, pdf.fileId), name: pdf.fileName })
    } catch (error) {
      logger.error('WHT credit note PDF unavailable for email', {
        organizationId: org,
        creditNoteId: note.id,
        ...errorSummary(error),
      })
      unready.push(note)
    }
  }
  if (unready.length) tally.failed += await markFailed(deps.db, org, unready, lease)
  let left = ready
  while (left.length) {
    const renewed = await renew(
      deps.db,
      org,
      left.map((p) => p.note.id),
      lease,
    )
    lease = renewed.lease
    left = left.filter((p) => renewed.ids.has(p.note.id))
    const part = left.slice(0, ATTACHMENTS_PER_EMAIL)
    left = left.slice(ATTACHMENTS_PER_EMAIL)
    if (!part.length) break
    const sending = await markSending(
      deps.db,
      org,
      part.map((p) => p.note.id),
      lease,
    )
    await sendPart(
      deps,
      org,
      to,
      part.filter((p) => sending.has(p.note.id)),
      lease,
      actor,
      tally,
    )
  }
}

/** Sends one claimed batch: grouped by remittance and vendor, one email each (10 notes a time). */
async function sendBatch(deps: DrainDeps, org: string, batch: readonly Claimed[], t: DrainTally) {
  const people = await peopleOf(deps.db, [
    ...new Set(batch.map((n) => n.requested_by).filter((x): x is string => x !== null)),
  ])
  const emails = await vendorEmails(deps.db, org, [...new Set(batch.map((n) => n.vendor_id))])
  const groups = new Map<string, Claimed[]>()
  for (const n of batch) {
    const key = `${n.remittance_id}:${n.vendor_id}:${n.requested_by ?? ''}`
    groups.set(key, [...(groups.get(key) ?? []), n])
  }
  for (const group of groups.values()) {
    const first = group[0]
    if (!first) continue
    const to = emails.get(first.vendor_id) ?? null
    const actor = first.requested_by ? people.get(first.requested_by) : undefined
    if (!to) {
      t.noEmail += await markNoEmail(
        deps.db,
        org,
        group.map((n) => n.id),
        first.lease,
      )
      continue
    }
    // Every note has a requester or a recorder; a missing one (a deleted user) can't be audited.
    if (!actor) {
      t.failed += await markFailed(deps.db, org, group, first.lease)
      continue
    }
    group.sort((a, b) => a.number - b.number)
    await sendGroup(deps, org, to, group, actor, t)
  }
}

/**
 * Sends one organization's due notes (one remittance's when given), batch after batch, until
 * none is due or `maxBatches` ran. Skipped (left queued) when the organization hasn't
 * `finance.tax` now. Never throws for a send: failures are recorded on the notes.
 */
export async function drainOrganization(
  deps: DrainDeps,
  organizationId: string,
  o: { remittanceId?: string; maxBatches?: number } = {},
): Promise<DrainTally> {
  const tally = emptyTally()
  if (!(await availabilityForOrganization(deps.db, organizationId)).has('finance.tax')) {
    tally.skippedOrganizations++
    return tally
  }
  for (let i = 0; i < (o.maxBatches ?? 20); i++) {
    const batch = await claim(deps.db, organizationId, o.remittanceId ?? null)
    if (!batch.length) break
    await sendBatch(deps, organizationId, batch, tally)
  }
  return tally
}

/** `finance credit-notes-send`: every organization with notes due, one after another. */
export async function drainAll(deps: DrainDeps): Promise<DrainTally & { organizations: number }> {
  const { rows } = await deps.db.execute<{ organization_id: string }>(sql`
    select distinct organization_id from wht_credit_notes
    where email_status in ('queued', 'failed') and email_next_at <= now()`)
  const total = { ...emptyTally(), organizations: rows.length }
  for (const { organization_id } of rows) {
    try {
      const t = await drainOrganization(deps, organization_id)
      total.sent += t.sent
      total.emails += t.emails
      total.failed += t.failed
      total.noEmail += t.noEmail
      total.skippedOrganizations += t.skippedOrganizations
    } catch (error) {
      // A claim refused by the database: the next run tries again.
      logger.error('credit-notes-send: an organization failed to run', {
        organizationId: organization_id,
        ...errorSummary(error),
      })
    }
  }
  return total
}

// ---- After commit ----------------------------------------------------------------------------

const running = new Set<Promise<unknown>>()

/**
 * Starts the drain for a remittance once the request has answered (setImmediate), never failing
 * it: whatever isn't sent stays queued for the cron.
 */
export function drainAfterCommit(deps: DrainDeps, organizationId: string, remittanceId: string) {
  const run = new Promise<void>((resolve) => {
    setImmediate(() => {
      drainOrganization(deps, organizationId, { remittanceId })
        .catch((error: unknown) =>
          logger.error('WHT credit note drain failed after commit', {
            organizationId,
            remittanceId,
            ...errorSummary(error),
          }),
        )
        .finally(resolve)
    })
  })
  running.add(run)
  void run.finally(() => running.delete(run))
}

/** For tests: waits for every drain started after commit. */
export async function drainsSettled(): Promise<void> {
  while (running.size) await Promise.all([...running])
}
