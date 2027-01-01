import {
  inQuietHours,
  lagosHour,
  lagosTodayIso,
  REMINDER_CATCH_UP_DAYS,
  REMINDER_MAX_ATTEMPTS,
  REMINDER_STAGE_DAYS,
  REMINDER_STAGES,
  type ReminderFacts,
  type ReminderStage,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { SYSTEM_ACTOR } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { organizations, paymentReminderRows, paymentReminders, paymentSettings } from '@/db/schema'
import type { Mailer } from '@/email/mailer'
import { errorSummary } from '@/lib/error-summary'
import { isDeadlock } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { type AuditInput, recordAudits } from '@/modules/audit/audit.service'
import { availabilityForOrganization } from '@/platform/snapshot'
import { schedulesOf } from '../money-read'
import { type BrandCache, type Delivered, deliver, type Outgoing } from './deliver'
import {
  factsOf,
  payLinksOf,
  type ReminderAccount,
  type ReminderPay,
  type ReminderSale,
  remindableSales,
  reminderPay,
  reminderRows,
  virtualAccountsOf,
} from './reminder-facts'

// The automatic reminders job (payments slice 4, Sales slice 7 plan §5, decision 0052): `pnpm
// payments remind`, hourly from 08:00 to 18:00 Lagos (a re-run is always safe; it retries the
// day's transient failures). At most once: each reminder is committed `sending`
// before its email goes, at most one per sale per Lagos day (manual ones count), and each row and
// stage once for good. Money, promises, the switch and `finance` are read at run time. Nothing is
// sent from 20:00 to 08:00 Lagos. It locks nothing it doesn't write, and logs counts only.

const BATCH = 100
/** A send still `sending` after this long never reported back: `unknown`, never repeated. */
const STALE_MINUTES = 15
/** The rows an automatic reminder names besides the overdue ones: those due within 3 days. */
const AUTOMATIC_DUE_WITHIN = -REMINDER_STAGE_DAYS.before_3

export type OrganizationRun = {
  organizationId: string
  sent: number
  failed: number
  unknown: number
  retried: number
  skipped: { noEmail: number; promised: number; remindedToday: number; pausedByFinance: number }
  /** The switch went off, or `finance` went away, during the run: it stopped before committing more. */
  stopped: boolean
}

export type ReminderRun =
  | { status: 'quiet_hours' }
  | { status: 'done'; unknown: number; organizations: OrganizationRun[] }

/**
 * `organizationId` limits a run to one organization (tests, and a support re-run for one
 * customer); `batchSize` is for tests that need several batches.
 */
export type RunScope = { organizationId?: string; batchSize?: number }

export { inQuietHours, lagosHour }

/**
 * Sends `sending` for over 15 minutes (by the database's clock: how long they have really been
 * waiting) never reported back: `unknown` (decision 0052).
 */
async function markUnknown(db: DbOrTx, scope: RunScope): Promise<number> {
  const rows = await db
    .update(paymentReminders)
    .set({ status: 'unknown', updatedAt: sql`now()` })
    .where(
      and(
        scope.organizationId
          ? eq(paymentReminders.organizationId, scope.organizationId)
          : undefined,
        eq(paymentReminders.status, 'sending'),
        sql`${paymentReminders.updatedAt} < now() - make_interval(mins => ${STALE_MINUTES}::int)`,
      ),
    )
    .returning({ id: paymentReminders.id })
  return rows.length
}

/** Organizations with the switch on, oldest first. */
async function switchedOn(db: DbOrTx, scope: RunScope): Promise<{ id: string; name: string }[]> {
  const { rows } = await db.execute<{ id: string; name: string }>(sql`
    select o.id, o.name from payment_settings ps
      join ${organizations} o on o.id = ps.organization_id
    where ps.reminders_on
      ${scope.organizationId ? sql`and o.id = ${scope.organizationId}::uuid` : sql``}
    order by o.id`)
  return rows
}

/** The switch is on and `finance` available, now: read again before each batch commits. */
async function stillOn(db: DbOrTx, organizationId: string, at: Date): Promise<boolean> {
  const [row] = await db
    .select({ on: paymentSettings.remindersOn })
    .from(paymentSettings)
    .where(eq(paymentSettings.organizationId, organizationId))
  if (!row?.on) return false
  return (await availabilityForOrganization(db, organizationId, at)).has('finance')
}

/** `when d between from and from + 2 then 'stage'` for each stage (d = today − due date). */
function stageCaseSql(daysPastDue: ReturnType<typeof sql>) {
  const whens = REMINDER_STAGES.map((stage) => {
    const from = REMINDER_STAGE_DAYS[stage]
    return sql`when ${daysPastDue} between ${from}::int and ${from + REMINDER_CATCH_UP_DAYS}::int then ${stage}`
  })
  return sql`(case ${sql.join(whens, sql` `)} end)`
}

type Candidate = { subscription_id: string; stages: { rowId: string; stage: ReminderStage }[] }

/**
 * The next `BATCH` active sales (by id, after `after`) with a live row of their newest schedule
 * version that reaches a stage today not yet sent (rows by `schedule_rows_due_idx`).
 */
async function candidates(
  db: DbOrTx,
  organizationId: string,
  today: string,
  after: string | null,
  batchSize: number,
): Promise<Candidate[]> {
  const days = Object.values(REMINDER_STAGE_DAYS)
  const earliest = Math.max(...days) + REMINDER_CATCH_UP_DAYS
  const latest = -Math.min(...days)
  const d = sql`(${today}::date - r.due_on)`
  const { rows } = await db.execute<Candidate>(sql`
    with due as (
      select r.subscription_id, r.id as row_id, ${stageCaseSql(d)} as stage
      from schedule_rows r
      where r.organization_id = ${organizationId} and r.voided_at is null
        and r.due_on between ${today}::date - ${earliest}::int and ${today}::date + ${latest}::int
        ${after ? sql`and r.subscription_id > ${after}::uuid` : sql``}
        and r.version = (select max(v.version) from schedule_rows v
          where v.organization_id = r.organization_id and v.subscription_id = r.subscription_id))
    select due.subscription_id,
      json_agg(json_build_object('rowId', due.row_id, 'stage', due.stage)) as stages
    from due join subscriptions s
      on s.organization_id = ${organizationId} and s.id = due.subscription_id
    where s.status = 'active' and due.stage is not null
      and not exists (select 1 from payment_reminder_rows pr
        where pr.schedule_row_id = due.row_id and pr.stage = due.stage::reminder_stage)
    group by due.subscription_id
    order by due.subscription_id
    limit ${batchSize}::int`)
  return rows
}

type Planned = {
  sale: ReminderSale
  /** The buyer's own email. */
  email: string
  facts: ReminderFacts
  stages: { rowId: string; stage: ReminderStage }[]
}

type Skipped = OrganizationRun['skipped']

/** What each candidate's reminder says, or why none goes (counted). */
async function plan(
  db: DbOrTx,
  organizationId: string,
  batch: readonly Candidate[],
  today: string,
  accounts: Map<string, ReminderAccount>,
  skipped: Skipped,
): Promise<Planned[]> {
  const ids = batch.map((c) => c.subscription_id)
  const sales = new Map(
    (await remindableSales(db, organizationId, ids, today)).map((s) => [s.id, s]),
  )
  const lines = await schedulesOf(db, organizationId, ids, today)
  const virtuals = await virtualAccountsOf(db, organizationId, sales.values())
  const reach: (Omit<Planned, 'facts'> & {
    rows: NonNullable<ReturnType<typeof reminderRows>>
    pay: ReminderPay
  })[] = []
  for (const c of batch) {
    const sale = sales.get(c.subscription_id)
    if (sale?.status !== 'active') continue
    const saleLines = lines.get(sale.id) ?? []
    const unpaid = new Set(
      saleLines.filter((l) => l.status !== 'paid' && l.status !== 'void').map((l) => l.id),
    )
    // Paid rows drop out: the money read model decides what is paid (decision 0042).
    const stages = c.stages.filter((s) => unpaid.has(s.rowId))
    if (stages.length === 0) continue
    if (sale.today) {
      skipped.remindedToday++
      continue
    }
    if (sale.financePaused) {
      skipped.pausedByFinance++
      continue
    }
    if (sale.pausedUntil) {
      skipped.promised++
      continue
    }
    const email = sale.email
    if (!email) {
      skipped.noEmail++
      continue
    }
    const rows = reminderRows(saleLines, today, AUTOMATIC_DUE_WITHIN)
    if (!rows) continue
    const pay = await reminderPay(db, sale, accounts, virtuals, saleLines, today)
    reach.push({ sale, email, rows, stages, pay })
  }
  // Links only for the sales a reminder goes to (one read and one insert for the batch).
  const links = await payLinksOf(
    db,
    organizationId,
    reach.map((r) => r.sale),
  )
  return reach.map(({ sale, email, rows, stages, pay }) => ({
    sale,
    email,
    facts: factsOf(sale, rows, pay.account, today, links.urls.has(sale.id), {
      ...pay.more,
      payPage: links.page,
      sentNotice: links.sent.has(sale.id),
    }),
    stages,
  }))
}

/**
 * Commits each planned reminder (`sending`) with its rows and stages, in one transaction, each in
 * its own savepoint: a sale reminded today already (a manual send, another run) or whose stages
 * were all taken drops out. Audits `finance.reminder.sent` per reminder (System, counts and
 * stages only). Returns what to send.
 */
async function commit(
  db: DbOrTx,
  org: { id: string; name: string },
  planned: readonly Planned[],
  today: string,
  skipped: Skipped,
): Promise<Outgoing[]> {
  return db.transaction(async (tx) => {
    const out: Outgoing[] = []
    const audits: AuditInput[] = []
    for (const p of planned) {
      const kept = await tx
        .transaction(async (sp) => {
          const [reminder] = await sp
            .insert(paymentReminders)
            .values({
              organizationId: org.id,
              entityId: p.sale.entityId,
              subscriptionId: p.sale.id,
              contactId: p.sale.contactId,
              kind: 'automatic',
              sentOn: today,
              facts: p.facts,
            })
            .onConflictDoNothing({
              target: [paymentReminders.subscriptionId, paymentReminders.sentOn],
            })
            .returning({ id: paymentReminders.id })
          if (!reminder) return null
          const rows = await sp
            .insert(paymentReminderRows)
            .values(
              p.stages.map((s) => ({
                organizationId: org.id,
                reminderId: reminder.id,
                subscriptionId: p.sale.id,
                scheduleRowId: s.rowId,
                stage: s.stage,
              })),
            )
            .onConflictDoNothing()
            .returning({ stage: paymentReminderRows.stage })
          // Every stage was taken meanwhile: no reminder (the savepoint rolls it back).
          if (rows.length === 0) throw new NothingLeft()
          return { id: reminder.id, stages: rows.map((r) => r.stage) }
        })
        .catch((error: unknown) => {
          if (error instanceof NothingLeft) return null
          throw error
        })
      if (!kept) {
        skipped.remindedToday++
        continue
      }
      out.push({
        reminderId: kept.id,
        subscriptionId: p.sale.id,
        organizationId: org.id,
        entityId: p.sale.entityId,
        sentOn: today,
        facts: p.facts,
        buyerName: p.sale.buyerName,
        buyerKind: p.sale.buyerKind,
        email: p.email,
        organizationName: org.name,
      })
      audits.push({
        organizationId: org.id,
        action: 'finance.reminder.sent',
        actor: SYSTEM_ACTOR,
        target: { type: 'subscription', id: p.sale.id, label: p.sale.number },
        metadata: {
          reminderId: kept.id,
          kind: 'automatic',
          stages: [...new Set(kept.stages)].sort(),
          rows: p.facts.rows.length,
          entityId: p.sale.entityId,
          projectId: p.sale.projectId,
        },
      })
    }
    if (audits.length) await recordAudits(tx, audits)
    return out
  })
}

class NothingLeft extends Error {}

/**
 * `commit`, once more if Postgres broke a deadlock by rolling it back (another run or a manual
 * send locking the same sales in another order): nothing of the first try was kept.
 */
async function commitWithRetry(
  db: DbOrTx,
  org: { id: string; name: string },
  planned: readonly Planned[],
  today: string,
  skipped: Skipped,
): Promise<Outgoing[]> {
  const before = { ...skipped }
  try {
    return await commit(db, org, planned, today, skipped)
  } catch (error) {
    if (!isDeadlock(error)) throw error
    Object.assign(skipped, before)
    return commit(db, org, planned, today, skipped)
  }
}

/**
 * Failed sends worth another go today: a transient failure the provider reported, under 3
 * attempts, on a sale still active with its buyer's email, not paused by finance or (automatic
 * ones) by a promise, and with no payment since the reminder (it would name money already paid). Each moves failed → sending (attempts
 * + 1) before it is sent again, so two runs can't both retry it.
 */
async function retries(
  db: DbOrTx,
  org: { id: string; name: string },
  today: string,
): Promise<Outgoing[]> {
  const { rows } = await db.execute<{
    id: string
    subscription_id: string
    kind: string
    attempts: number
  }>(sql`
    select pr.id, pr.subscription_id, pr.kind::text as kind, pr.attempts
    from payment_reminders pr
    join subscriptions s on s.organization_id = pr.organization_id and s.id = pr.subscription_id
    where pr.organization_id = ${org.id} and pr.status = 'failed' and pr.failure = 'transient'
      and pr.attempts < ${REMINDER_MAX_ATTEMPTS}::int and pr.sent_on = ${today}::date
      and s.status = 'active'
      and not exists (select 1 from receipts rc
        where rc.organization_id = pr.organization_id and rc.subscription_id = pr.subscription_id
          -- uuidv7 ids carry the clock time they were made (created_at is the transaction's).
          and rc.status <> 'reversed' and rc.id > pr.id)
    order by pr.id`)
  if (rows.length === 0) return []
  const sales = new Map(
    (
      await remindableSales(
        db,
        org.id,
        rows.map((r) => r.subscription_id),
        today,
      )
    ).map((s) => [s.id, s]),
  )
  const out: Outgoing[] = []
  for (const r of rows) {
    const sale = sales.get(r.subscription_id)
    if (!sale?.email || sale.financePaused) continue
    if (r.kind === 'automatic' && sale.pausedUntil) continue
    const [moved] = await db
      .update(paymentReminders)
      .set({ status: 'sending', attempts: r.attempts + 1, failure: null, updatedAt: sql`now()` })
      .where(
        and(
          eq(paymentReminders.organizationId, org.id),
          eq(paymentReminders.id, r.id),
          eq(paymentReminders.status, 'failed'),
          eq(paymentReminders.attempts, r.attempts),
        ),
      )
      .returning({ facts: paymentReminders.facts, entityId: paymentReminders.entityId })
    if (!moved) continue
    out.push({
      reminderId: r.id,
      subscriptionId: r.subscription_id,
      organizationId: org.id,
      entityId: moved.entityId,
      sentOn: today,
      facts: moved.facts,
      buyerName: sale.buyerName,
      buyerKind: sale.buyerKind,
      email: sale.email,
      organizationName: org.name,
    })
  }
  return out
}

async function runOrganization(
  db: DbOrTx,
  mailer: Mailer,
  org: { id: string; name: string },
  now: () => Date,
  today: string,
  batchSize: number,
): Promise<OrganizationRun> {
  const result: OrganizationRun = {
    organizationId: org.id,
    sent: 0,
    failed: 0,
    unknown: 0,
    retried: 0,
    skipped: { noEmail: 0, promised: 0, remindedToday: 0, pausedByFinance: 0 },
    stopped: false,
  }
  const tally = (d: Delivered) => {
    result.sent += d.sent
    result.failed += d.failed
    result.unknown += d.unknown
  }
  const brands: BrandCache = new Map()
  const accounts = new Map<string, ReminderAccount>()
  const again = await retries(db, org, today)
  result.retried = again.length
  tally(await deliver(db, mailer, again, brands))
  let after: string | null = null
  for (;;) {
    const batch = await candidates(db, org.id, today, after, batchSize)
    if (batch.length === 0) break
    after = batch[batch.length - 1]?.subscription_id ?? null
    // A long run that reaches 20:00 Lagos stops before committing anything more.
    if (inQuietHours(now())) break
    const planned = await plan(db, org.id, batch, today, accounts, result.skipped)
    // Turned off (or `finance` gone) mid-run: nothing more is committed or sent.
    if (!(await stillOn(db, org.id, now()))) {
      result.stopped = true
      break
    }
    const outgoing = await commitWithRetry(db, org, planned, today, result.skipped)
    tally(await deliver(db, mailer, outgoing, brands))
    if (batch.length < batchSize) break
  }
  return result
}

/**
 * The daily run. Refuses in quiet hours ("Quiet hours in Lagos: nothing sent."). Otherwise marks
 * stale sends `unknown`, then, for each organization with the switch on and `finance` available
 * now, retries today's transient failures and sends each sale's due stages.
 */
export async function runReminders(
  db: DbOrTx,
  mailer: Mailer,
  now: () => Date,
  scope: RunScope = {},
): Promise<ReminderRun> {
  const at = now()
  if (inQuietHours(at)) return { status: 'quiet_hours' }
  const today = lagosTodayIso(at)
  const unknown = await markUnknown(db, scope)
  const organizationsRun: OrganizationRun[] = []
  for (const org of await switchedOn(db, scope)) {
    // Availability at run time: an organization that lost `finance` gets nothing.
    if (!(await availabilityForOrganization(db, org.id, at)).has('finance')) continue
    try {
      organizationsRun.push(
        await runOrganization(db, mailer, org, now, today, scope.batchSize ?? BATCH),
      )
    } catch (error) {
      // One organization's failure never stops the others; the next run picks it up.
      logger.error('Reminder run failed for an organization', {
        organizationId: org.id,
        ...errorSummary(error),
      })
    }
  }
  return { status: 'done', unknown, organizations: organizationsRun }
}
