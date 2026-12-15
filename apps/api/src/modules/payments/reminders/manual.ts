import {
  MANUAL_DUE_WITHIN_DAYS,
  type ReminderFacts,
  type ReminderPreview,
  type ReminderSkip,
  type SendRemindersOutput,
} from '@vento/shared'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { actorOf } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { auditEvents, paymentReminders, subscriptions } from '@/db/schema'
import type { Mailer } from '@/email/mailer'
import { reminderWords } from '@/email/templates/reminder'
import { notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { schedulesOf } from '../money-read'
import { moneyScope } from '../receipt-access'
import { type BrandCache, deliver, type Outgoing, reminderBrand } from './deliver'
import {
  factsOf,
  type ReminderAccount,
  type ReminderSale,
  remindableSales,
  reminderAccount,
  reminderRows,
} from './reminder-facts'

// Send reminder (Sales slice 7 plan §5, question 8): Sales' manual reminders, in payments' words
// and record. Up to 50 sales, each previewed exactly as sent; overdue wording when anything is
// overdue, else the next rows due within 7 days, else skipped. At most one reminder per sale per
// Lagos day, automatic ones included. A promise doesn't stop a manual reminder (the preview shows
// it). Every id must be in the member's company and project limits, or the whole call is
// NOT_FOUND. Emails go after the commit; the audit holds ids and counts only.

export type ManualCtx = Pick<
  ServiceContext,
  'db' | 'organizationId' | 'organizationName' | 'member' | 'user'
>

type Decided =
  | { sale: ReminderSale; skip: ReminderSkip; facts: ReminderFacts | null }
  | { sale: ReminderSale; skip: null; facts: ReminderFacts }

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
  const accounts = new Map<string, ReminderAccount>()
  const out: Decided[] = []
  for (const id of ids) {
    const sale = sales.get(id)
    if (!sale) throw notFound()
    // Only active sales are chased by reminders (offered sales are Sales' own follow-up).
    const rows =
      sale.status === 'active'
        ? reminderRows(lines.get(id) ?? [], today, MANUAL_DUE_WITHIN_DAYS)
        : null
    const facts = rows
      ? factsOf(sale, rows, await reminderAccount(db, sale, accounts), today)
      : null
    if (!sale.email) out.push({ sale, skip: 'no_email', facts })
    else if (sale.remindedToday) out.push({ sale, skip: 'reminded_today', facts })
    else if (!facts) out.push({ sale, skip: 'not_overdue_or_due', facts })
    else out.push({ sale, skip: null, facts })
  }
  return out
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
  today: string,
): Promise<ReminderPreview> {
  await assertInScope(ctx.db, ctx, subscriptionIds)
  const brands: BrandCache = new Map()
  const items = []
  for (const d of await decide(ctx.db, ctx, subscriptionIds, today)) {
    const words =
      d.skip === null
        ? reminderWords({
            facts: d.facts,
            buyerName: d.sale.buyerName,
            organizationName: ctx.organizationName,
            sentOn: today,
            brand: await reminderBrand(ctx.db, d.sale, brands),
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
      promiseOn: d.sale.pausedUntil,
    })
  }
  return { items }
}

type SentMetadata = {
  requestKey: string
  reminderIds: string[]
  skipped: SendRemindersOutput['skipped']
}

/** The first answer to this person's `requestKey`, read back from its audit event and reminders. */
async function earlierAnswer(
  db: DbOrTx,
  ctx: ManualCtx,
  requestKey: string,
): Promise<SendRemindersOutput | null> {
  const [event] = await db
    .select({ metadata: auditEvents.metadata })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.organizationId, ctx.organizationId),
        eq(auditEvents.actorUserId, ctx.user.id),
        eq(auditEvents.action, 'sales.reminder.sent'),
        sql`${auditEvents.metadata}->>'requestKey' = ${requestKey}`,
      ),
    )
    .limit(1)
  if (!event) return null
  const m = event.metadata as SentMetadata
  const statuses = m.reminderIds.length
    ? await db
        .select({ status: paymentReminders.status })
        .from(paymentReminders)
        .where(
          and(
            eq(paymentReminders.organizationId, ctx.organizationId),
            inArray(paymentReminders.id, m.reminderIds),
          ),
        )
    : []
  // In flight or sent both read as sent: the first request is still delivering them.
  const failed = statuses.filter((s) => s.status === 'failed').length
  return { sent: statuses.length - failed, failed, skipped: m.skipped }
}

/**
 * Records a manual reminder for each sale that can have one, audits the send once, and emails
 * after the commit. Idempotent on `requestKey` (per person): the same key answers as the first.
 */
export async function sendManual(
  ctx: ManualCtx,
  mailer: Mailer,
  input: { subscriptionIds: readonly string[]; requestKey: string },
  today: string,
): Promise<SendRemindersOutput> {
  await assertInScope(ctx.db, ctx, input.subscriptionIds)
  const committed = await ctx.db.transaction(async (tx) => {
    // Two taps with one key queue here; the second finds the first's answer.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`reminders:${ctx.organizationId}:${ctx.user.id}:${input.requestKey}`}::text, 0))`,
    )
    const earlier = await earlierAnswer(tx, ctx, input.requestKey)
    if (earlier) return { earlier, outgoing: [] as Outgoing[], skipped: [] }
    const skipped: SendRemindersOutput['skipped'] = []
    const outgoing: Outgoing[] = []
    for (const d of await decide(tx, ctx, input.subscriptionIds, today)) {
      const email = d.sale.email
      if (d.skip !== null || !email) {
        skipped.push({ subscriptionId: d.sale.id, reason: d.skip ?? 'no_email' })
        continue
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
      if (!reminder) {
        skipped.push({ subscriptionId: d.sale.id, reason: 'reminded_today' })
        continue
      }
      outgoing.push({
        reminderId: reminder.id,
        subscriptionId: d.sale.id,
        organizationId: ctx.organizationId,
        entityId: d.sale.entityId,
        sentOn: today,
        facts: d.facts,
        buyerName: d.sale.buyerName,
        email,
        organizationName: ctx.organizationName,
      })
    }
    if (outgoing.length) {
      const metadata: SentMetadata & { count: number; subscriptionIds: string[] } = {
        requestKey: input.requestKey,
        count: outgoing.length,
        subscriptionIds: outgoing.map((o) => o.subscriptionId),
        reminderIds: outgoing.map((o) => o.reminderId),
        skipped,
      }
      await recordAudit(tx, {
        organizationId: ctx.organizationId,
        action: 'sales.reminder.sent',
        actor: actorOf(ctx),
        target: { type: 'organization', id: ctx.organizationId, label: ctx.organizationName },
        metadata,
      })
    }
    return { earlier: null, outgoing, skipped }
  })
  if (committed.earlier) return committed.earlier
  const d = await deliver(ctx.db, mailer, committed.outgoing, new Map())
  return { sent: d.sent, failed: d.failed, skipped: committed.skipped }
}
