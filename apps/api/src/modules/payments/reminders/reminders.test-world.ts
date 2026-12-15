import { addDays } from '@vento/shared'
import { and, asc, eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { auditEvents, paymentReminderRows, paymentReminders, scheduleRows } from '@/db/schema'
import { createMemoryTransport } from '@/email/transports/memory'
import { TODAY } from '@/modules/sales/sales.test-world'
import { subscriptionMoney } from '../money-read'
import { DEPOSIT, receiptsWorld } from '../receipts.test-world'
import { runReminders } from './run'

// The reminder tests' world (Sales slice 7 plan §8): the receipts world (Victoria Gardens, Wema
// Bank NGN and GBP accounts; Adaeze and Chidi with emails) with helpers to make an active sale
// and move its schedule so a chosen instalment falls on a chosen day (test-only: no flow
// back-dates a sale), turn the switch on, and run the job at a fixed Lagos hour.

export const GBP_RATE = '1960'

/** 09:00 Lagos on `day`: inside the sending hours. */
export const at = (day: string, time = '09:00') => new Date(`${day}T${time}:00+01:00`)

/** Moves every schedule row of a sale `days` later (replica role: the row guards stay off). */
export async function shift(tx: DbOrTx, subscriptionId: string, days: number): Promise<void> {
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(sql`update schedule_rows set due_on = due_on + ${days}::int
    where subscription_id = ${subscriptionId}`)
  await tx.execute(sql`set local session_replication_role = origin`)
}

export async function remindersWorld(tx: DbOrTx) {
  const w = await receiptsWorld(tx)
  const mailer = createMemoryTransport()
  const instalments = (subscriptionId: string) =>
    tx
      .select({ id: scheduleRows.id, dueOn: scheduleRows.dueOn, amount: scheduleRows.amount })
      .from(scheduleRows)
      .where(
        and(
          eq(scheduleRows.organizationId, w.org.id),
          eq(scheduleRows.subscriptionId, subscriptionId),
          eq(scheduleRows.kind, 'instalment'),
        ),
      )
      .orderBy(asc(scheduleRows.position))
  /**
   * An active sale (deposit paid) of `unit` whose instalment `n` (1-based) is due on `dueOn`.
   * GBP sales at ₦1,960 into the Wema Bank GBP account.
   */
  const activeSale = async (
    unit: string,
    o: { contactId?: string; gbp?: boolean; n?: number; dueOn: string },
  ) => {
    const contactId = o.contactId ?? (o.gbp ? w.chidi.id : w.adaeze.id)
    // C-01 and C-02 are 4-bed terraces at ₦98,000,000 on the list.
    const listPrice = unit.startsWith('C-') ? '98000000.00' : undefined
    const sub = await w.offer(unit, contactId, {
      ...(listPrice && { listPrice }),
      ...(o.gbp && { fx: { rate: GBP_RATE } }),
    })
    const currency = o.gbp ? 'GBP' : 'NGN'
    const deposit =
      (await subscriptionMoney(tx, w.org.id, [{ id: sub, currency }], TODAY)).get(sub)
        ?.depositAmount ?? DEPOSIT
    await w.record(w.tunde.user, sub, deposit, {
      email: false,
      ...(o.gbp && {
        currency: 'GBP' as const,
        fx: { rate: GBP_RATE, source: 'cbn_official' as const, date: TODAY },
        method: 'foreign_transfer' as const,
        account: w.vgGbp,
      }),
    })
    const rows = await instalments(sub)
    const row = rows[(o.n ?? 1) - 1]
    if (!row) throw new Error('no such instalment')
    const days = Math.round((Date.parse(o.dueOn) - Date.parse(row.dueOn)) / 86_400_000)
    await shift(tx, sub, days)
    return { id: sub, rows: await instalments(sub) }
  }
  const turnOn = () => w.client(w.aisha.user).client.finance.settings.setReminders({ on: true })
  /** The job as cron runs it, at 09:00 Lagos on `day` (or `when`). */
  const run = async (day: string = TODAY, when?: Date) => {
    const out = await runReminders(tx, mailer, () => when ?? at(day))
    if (out.status !== 'done') return null
    return out.organizations.find((o) => o.organizationId === w.org.id) ?? null
  }
  const reminders = (subscriptionId?: string) =>
    tx
      .select()
      .from(paymentReminders)
      .where(
        and(
          eq(paymentReminders.organizationId, w.org.id),
          subscriptionId ? eq(paymentReminders.subscriptionId, subscriptionId) : undefined,
        ),
      )
      .orderBy(asc(paymentReminders.id))
  const stages = (subscriptionId: string) =>
    tx
      .select({ rowId: paymentReminderRows.scheduleRowId, stage: paymentReminderRows.stage })
      .from(paymentReminderRows)
      .where(
        and(
          eq(paymentReminderRows.organizationId, w.org.id),
          eq(paymentReminderRows.subscriptionId, subscriptionId),
        ),
      )
  const audits = (action: string) =>
    tx
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.organizationId, w.org.id), eq(auditEvents.action, action)))
      .orderBy(asc(auditEvents.id))
  /** A sale's emails: the buyer's inbox. */
  const inbox = (email: string) => mailer.to(email)
  return {
    ...w,
    mailer,
    activeSale,
    turnOn,
    run,
    reminders,
    stages,
    audits,
    inbox,
    day: (n: number) => addDays(TODAY, n),
  }
}

export type RemindersWorld = Awaited<ReturnType<typeof remindersWorld>>
