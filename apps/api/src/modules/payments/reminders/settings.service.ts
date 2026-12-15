import { hasPermission, type PaymentSettings } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { contacts, paymentSettings, subscriptions, users } from '@/db/schema'
import { recordAudit } from '@/modules/audit/audit.service'
import { moneyScope } from '../receipt-access'

// Automatic reminders' switch (Sales slice 7 plan §5): one per organization, off until someone
// with Finance edit and every company turns it on (the router checks both). The row is made on the
// first change; absent reads off. Turning it on or off is audited before → after.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'organizationName' | 'member' | 'user'>

/** Active sales in the viewer's reach whose buyer has no email: they won't get reminders. */
async function buyersWithoutEmail(db: DbOrTx, ctx: Ctx): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(distinct ${subscriptions.contactId})::int` })
    .from(subscriptions)
    .innerJoin(
      contacts,
      and(
        eq(contacts.organizationId, subscriptions.organizationId),
        eq(contacts.id, subscriptions.contactId),
      ),
    )
    .where(and(moneyScope(ctx), eq(subscriptions.status, 'active'), sql`${contacts.email} is null`))
  return row?.n ?? 0
}

function canChange(ctx: Ctx): boolean {
  return (
    hasPermission(ctx.member.permissions, 'finance', 'edit') &&
    ctx.member.entityIds === null &&
    ctx.member.projectIds === null
  )
}

export async function getPaymentSettings(ctx: Ctx, db: DbOrTx = ctx.db): Promise<PaymentSettings> {
  const [row] = await db
    .select({
      on: paymentSettings.remindersOn,
      at: paymentSettings.remindersChangedAt,
      byName: users.name,
    })
    .from(paymentSettings)
    .leftJoin(users, eq(users.id, paymentSettings.remindersChangedByUserId))
    .where(eq(paymentSettings.organizationId, ctx.organizationId))
  return {
    remindersOn: row?.on ?? false,
    changedByName: row?.byName ?? null,
    changedAt: row?.at ? row.at.toISOString() : null,
    buyersWithoutEmail: await buyersWithoutEmail(db, ctx),
    canChange: canChange(ctx),
  }
}

/** Turns automatic reminders on or off. The same state again changes and audits nothing. */
export async function setReminders(ctx: Ctx, on: boolean): Promise<PaymentSettings> {
  return ctx.db.transaction(async (tx) => {
    // Two people switching at once (even the first time, with no row to lock) take turns, so the
    // second sees the first's change and audits only a real one.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`payment-settings:${ctx.organizationId}`}::text, 0))`,
    )
    const [before] = await tx
      .select({ on: paymentSettings.remindersOn })
      .from(paymentSettings)
      .where(eq(paymentSettings.organizationId, ctx.organizationId))
    const was = before?.on ?? false
    if (was === on) return getPaymentSettings(ctx, tx)
    const changed = {
      remindersOn: on,
      remindersChangedByUserId: ctx.user.id,
      remindersChangedAt: sql`now()`,
    }
    await tx
      .insert(paymentSettings)
      .values({ organizationId: ctx.organizationId, ...changed })
      .onConflictDoUpdate({
        target: paymentSettings.organizationId,
        set: { ...changed, updatedAt: sql`now()` },
      })
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: on ? 'finance.reminders.turned_on' : 'finance.reminders.turned_off',
      actor: actorOf(ctx),
      target: { type: 'organization', id: ctx.organizationId, label: ctx.organizationName },
      before: { remindersOn: was },
      after: { remindersOn: on },
    })
    return getPaymentSettings(ctx, tx)
  })
}
