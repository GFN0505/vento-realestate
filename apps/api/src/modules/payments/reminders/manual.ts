import {
  lagosTodayIso,
  MANUAL_DUE_WITHIN_DAYS,
  REMINDER_MAX_ATTEMPTS,
  type ReminderFacts,
  type ReminderPreview,
  type ReminderSkip,
  type SendRemindersOutput,
} from '@vento/shared'
import { and, eq, inArray, lt, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { actorOf } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { paymentReminderRequests, paymentReminders, subscriptions } from '@/db/schema'
import type { Mailer } from '@/email/mailer'
import { reminderWords } from '@/email/templates/reminder'
import { conflict, notFound } from '@/lib/errors'
import { type AuditInput, recordAudits } from '@/modules/audit/audit.service'
import { schedulesOf } from '../money-read'
import { moneyScope } from '../receipt-access'
import { type BrandCache, deliver, type Outgoing, reminderBrand } from './deliver'
import {
  factsOf,
  payLinksOf,
  payUrlsOf,
  type ReminderAccount,
  type ReminderPay,
  type ReminderSale,
  remindableSales,
  reminderPay,
  reminderRows,
  virtualAccountsOf,
} from './reminder-facts'
import { inQuietHours } from './run'

// Send reminder (Sales slice 7 plan §5, question 8): Sales' manual reminders, in payments' words
// and record. Up to 50 sales, each previewed exactly as sent; overdue wording when anything is
// overdue, else the next rows due within 7 days, else skipped. At most one reminder per sale per
// Lagos day, automatic ones included; today's that failed with a transient error goes again (up to
// 3 attempts). A promise doesn't stop a manual reminder (the preview shows it); finance's pause
// does, and Sales sees only "Paused by finance". Every id must be in the member's company and
// project limits, or the whole call is NOT_FOUND. Nothing is sent from 20:00 to 08:00 Lagos.
// Emails go after the commit; the audit holds ids only, one event per sale.

export type ManualCtx = Pick<
  ServiceContext,
  'db' | 'organizationId' | 'organizationName' | 'member' | 'user'
>

/** What happens to one sale: a new reminder, today's failed one again, or a skip. */
type Decided =
  | { sale: ReminderSale; skip: ReminderSkip; facts: null }
  | { sale: ReminderSale; skip: null; facts: ReminderFacts; retryId: string | null }

/** Every id in the member's reach, or NOT_FOUND for the whole call. */
async function assertInScope(db: DbOrTx, ctx: ManualCtx, ids: readonly string[]): Promise<void> {
  const found = await db
    .select({ id: subscriptions.id })
    .from(subscriptions)
    .where(and(moneyScope(ctx), inArray(subscriptions.id, [...ids])))
  if (found.length !== new Set(ids).size) throw notFound()
}

/** Each sale's message, or why it is skipped, in the order asked. */
async function decide(
  db: DbOrTx,
  ctx: ManualCtx,
  ids: readonly string[],
  today: string,
): Promise<Decided[]> {
  const sales = new Map(
    (await remindableSales(db, ctx.organizationId, ids, today)).map((s) => [s.id, s]),
  )
  const lines = await schedulesOf(db, ctx.organizationId, ids, today)
  const virtuals = await virtualAccountsOf(db, ctx.organizationId, sales.values())
  const accounts = new Map<string, ReminderAccount>()
  // Facts are drawn once the links are known: links are made only for the sales that get one.
  const pending: {
    i: number
    sale: ReminderSale
    rows: NonNullable<ReturnType<typeof reminderRows>>
    pay: ReminderPay
  }[] = []
  const out: (Decided | null)[] = []
  for (const id of ids) {
    const sale = sales.get(id)
    if (!sale) throw notFound()
    const skip = (s: ReminderSkip) => out.push({ sale, skip: s, facts: null })
    if (!sale.email) skip('no_email')
    else if (sale.financePaused) skip('paused_by_finance')
    else if (sale.today?.retryable) {
      // The same message again: a reminder keeps what it said (0081).
      out.push({ sale, skip: null, facts: sale.today.facts, retryId: sale.today.id })
    } else if (sale.today) skip(sale.today.status === 'failed' ? 'failed_today' : 'reminded_today')
    else {
      // Only active sales are chased by reminders (offered sales are Sales' own follow-up).
      const rows =
        sale.status === 'active'
          ? reminderRows(lines.get(id) ?? [], today, MANUAL_DUE_WITHIN_DAYS)
          : null
      if (!rows) skip('not_overdue_or_due')
      else {
        const saleLines = lines.get(id) ?? []
        const pay = await reminderPay(db, sale, accounts, virtuals, saleLines, today)
        pending.push({ i: out.length, sale, rows, pay })
        out.push(null)
      }
    }
  }
  const links = await payLinksOf(
    db,
    ctx.organizationId,
    pending.map((p) => p.sale),
  )
  for (const p of pending) {
    const facts = factsOf(p.sale, p.rows, p.pay.account, today, links.urls.has(p.sale.id), {
      ...p.pay.more,
      payPage: links.page,
      sentNotice: links.sent.has(p.sale.id),
    })
    out[p.i] = { sale: p.sale, skip: null, facts, retryId: null }
  }
  return out.filter((d): d is Decided => d !== null)
}

function maskEmail(email: string | null): string | null {
  if (!email) return null
  const [user = '', domain = ''] = email.split('@')
  return `${user.slice(0, 1)}•••@${domain}`
}

/** The Send reminder sheet: each buyer's email exactly as it would go today, or why it won't. */
export async function previewManual(
  ctx: ManualCtx,
  subscriptionIds: readonly string[],
  now: Date,
): Promise<ReminderPreview> {
  await assertInScope(ctx.db, ctx, subscriptionIds)
  const today = lagosTodayIso(now)
  const brands: BrandCache = new Map()
  const items = []
  const decided = await decide(ctx.db, ctx, subscriptionIds, today)
  const urls = await payUrlsOf(
    ctx.db,
    decided.flatMap((d) =>
      d.facts
        ? [{ organizationId: ctx.organizationId, subscriptionId: d.sale.id, facts: d.facts }]
        : [],
    ),
  )
  for (const d of decided) {
    const words =
      d.skip === null
        ? reminderWords({
            facts: d.facts,
            buyerName: d.sale.buyerName,
            buyerKind: d.sale.buyerKind,
            organizationName: ctx.organizationName,
            sentOn: today,
            brand: await reminderBrand(ctx.db, d.sale, brands),
            ...(urls.has(d.sale.id) && { payUrl: urls.get(d.sale.id) }),
          })
        : null
    items.push({
      subscriptionId: d.sale.id,
      number: d.sale.number,
      buyerName: d.sale.buyerName,
      maskedEmail: maskEmail(d.sale.email),
      subject: words?.subject ?? null,
      lines: words?.lines ?? [],
      skip: d.skip,
      // What staff see everywhere (the newest call's promise); the cap is the job's alone.
      promiseOn: d.sale.promisedUntil,
    })
  }
  return { items }
}

/** A request key is answered from its record for a day; after that it is spent. */
const KEY_LIFETIME_HOURS = 24

const sortedIds = (ids: readonly string[]) => [...new Set(ids)].sort()

/**
 * The first answer to this person's `requestKey`, read back from its record and its reminders'
 * statuses now. The same key for other sales, or after a day, is `request_key_reused`.
 */
async function earlierAnswer(
  db: DbOrTx,
  ctx: ManualCtx,
  input: { subscriptionIds: readonly string[]; requestKey: string },
): Promise<SendRemindersOutput | null> {
  const [request] = await db
    .select({
      subscriptionIds: paymentReminderRequests.subscriptionIds,
      reminderIds: paymentReminderRequests.reminderIds,
      skipped: paymentReminderRequests.skipped,
      fresh: sql<boolean>`${paymentReminderRequests.createdAt} > now() - make_interval(hours => ${KEY_LIFETIME_HOURS}::int)`,
    })
    .from(paymentReminderRequests)
    .where(
      and(
        eq(paymentReminderRequests.organizationId, ctx.organizationId),
        eq(paymentReminderRequests.userId, ctx.user.id),
        eq(paymentReminderRequests.requestKey, input.requestKey),
      ),
    )
  if (!request) return null
  const same = sortedIds(input.subscriptionIds).join() === request.subscriptionIds.join()
  if (!same || !request.fresh) {
    throw conflict(
      'request_key_reused',
      'This send was already used for other buyers. Close the sheet and send again.',
    )
  }
  const statuses = request.reminderIds.length
    ? await db
        .select({ status: paymentReminders.status })
        .from(paymentReminders)
        .where(
          and(
            eq(paymentReminders.organizationId, ctx.organizationId),
            inArray(paymentReminders.id, request.reminderIds),
          ),
        )
    : []
  const count = (s: string) => statuses.filter((r) => r.status === s).length
  // Still `sending` reads as sent: the first request is delivering it now.
  return {
    sent: count('sent') + count('sending'),
    failed: count('failed'),
    unknown: count('unknown'),
    skipped: request.skipped as SendRemindersOutput['skipped'],
  }
}

/** Records (or moves back to `sending`) the reminder for one decided sale; null if taken. */
async function claim(
  tx: DbOrTx,
  ctx: ManualCtx,
  d: Extract<Decided, { skip: null }>,
  today: string,
): Promise<string | null> {
  if (d.retryId) {
    const [moved] = await tx
      .update(paymentReminders)
      .set({
        status: 'sending',
        attempts: sql`${paymentReminders.attempts} + 1`,
        failure: null,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(paymentReminders.organizationId, ctx.organizationId),
          eq(paymentReminders.id, d.retryId),
          eq(paymentReminders.status, 'failed'),
          eq(paymentReminders.failure, 'transient'),
          lt(paymentReminders.attempts, REMINDER_MAX_ATTEMPTS),
        ),
      )
      .returning({ id: paymentReminders.id })
    return moved?.id ?? null
  }
  const [reminder] = await tx
    .insert(paymentReminders)
    .values({
      organizationId: ctx.organizationId,
      entityId: d.sale.entityId,
      subscriptionId: d.sale.id,
      contactId: d.sale.contactId,
      kind: 'manual',
      sentOn: today,
      sentByUserId: ctx.user.id,
      facts: d.facts,
    })
    .onConflictDoNothing({ target: [paymentReminders.subscriptionId, paymentReminders.sentOn] })
    .returning({ id: paymentReminders.id })
  return reminder?.id ?? null
}

/**
 * Records a manual reminder for each sale that can have one (today's transient failure goes
 * again), audits each sale, and emails after the commit. Idempotent on `requestKey` (per person,
 * for a day): the same key answers as the first, even when everything was skipped. Refused from
 * 20:00 to 08:00 Lagos.
 */
export async function sendManual(
  ctx: ManualCtx,
  mailer: Mailer,
  input: { subscriptionIds: readonly string[]; requestKey: string },
  now: Date,
  /** Finance's Buyers who owe says so in the audit; Sales' page leaves it out (as before). */
  opts: { via?: 'finance' } = {},
): Promise<SendRemindersOutput> {
  await assertInScope(ctx.db, ctx, input.subscriptionIds)
  if (inQuietHours(now)) {
    throw conflict(
      'quiet_hours',
      'Reminders aren’t sent between 8pm and 8am Lagos time. Send them after 8am.',
    )
  }
  const today = lagosTodayIso(now)
  const committed = await ctx.db.transaction(async (tx) => {
    // Two taps with one key queue here; the second finds the first's answer.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`reminders:${ctx.organizationId}:${ctx.user.id}:${input.requestKey}`}::text, 0))`,
    )
    const earlier = await earlierAnswer(tx, ctx, input)
    if (earlier) return { earlier, outgoing: [] as Outgoing[], skipped: [] }
    const skipped: SendRemindersOutput['skipped'] = []
    const outgoing: Outgoing[] = []
    const audits: AuditInput[] = []
    const decided = await decide(tx, ctx, input.subscriptionIds, today)
    // Sales locked in id order (the guard reads each FOR SHARE), as the job takes them: two sends
    // over the same buyers can't deadlock.
    const ordered = [...decided].sort((a, b) => (a.sale.id < b.sale.id ? -1 : 1))
    for (const d of ordered) {
      const email = d.sale.email
      if (d.skip !== null || !email) {
        skipped.push({ subscriptionId: d.sale.id, reason: d.skip ?? 'no_email' })
        continue
      }
      const reminderId = await claim(tx, ctx, d, today)
      if (!reminderId) {
        skipped.push({ subscriptionId: d.sale.id, reason: 'reminded_today' })
        continue
      }
      outgoing.push({
        reminderId,
        subscriptionId: d.sale.id,
        organizationId: ctx.organizationId,
        entityId: d.sale.entityId,
        sentOn: today,
        facts: d.facts,
        buyerName: d.sale.buyerName,
        buyerKind: d.sale.buyerKind,
        email,
        organizationName: ctx.organizationName,
      })
      audits.push({
        organizationId: ctx.organizationId,
        action: 'sales.reminder.sent',
        actor: actorOf(ctx),
        target: { type: 'subscription', id: d.sale.id, label: d.sale.number },
        metadata: {
          requestKey: input.requestKey,
          reminderId,
          retry: d.retryId !== null,
          entityId: d.sale.entityId,
          projectId: d.sale.projectId,
          ...(opts.via && { via: opts.via }),
        },
      })
    }
    // The answer keeps the order asked.
    const asked = new Map(input.subscriptionIds.map((id, i) => [id, i]))
    skipped.sort((a, b) => (asked.get(a.subscriptionId) ?? 0) - (asked.get(b.subscriptionId) ?? 0))
    await tx.insert(paymentReminderRequests).values({
      organizationId: ctx.organizationId,
      userId: ctx.user.id,
      requestKey: input.requestKey,
      subscriptionIds: sortedIds(input.subscriptionIds),
      reminderIds: outgoing.map((o) => o.reminderId),
      skipped,
    })
    if (audits.length) await recordAudits(tx, audits)
    return { earlier: null, outgoing, skipped }
  })
  if (committed.earlier) return committed.earlier
  const d = await deliver(ctx.db, mailer, committed.outgoing, new Map())
  return { sent: d.sent, failed: d.failed, unknown: d.unknown, skipped: committed.skipped }
}
