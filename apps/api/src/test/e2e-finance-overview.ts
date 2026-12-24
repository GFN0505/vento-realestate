import { addDays, Decimal, lagosMonthOf, lagosTodayIso } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { Db } from '@/db/client'
import { receipts } from '@/db/schema'
import { saleOn } from '@/db/seed-receipts'
import { env } from '@/env'
import { assertLocalOnly } from '@/lib/local-only'
import { scheduleOf } from '@/modules/payments/money-read'

/*
 * The Finance overview's e2e data (Finance slice 1, J-FIN-12), on top of the allocations fixture
 * with its `overdue` chase: one of Tunde Bakare's earlier receipts moved into last month (so
 * Collected has a last month), and Adaeze Okonkwo's next unpaid instalment brought to 3 days
 * from today (so Buyers who owe has someone due this week, in another company than Tunde). Both
 * bypass the guards, so they refuse themselves anywhere but a local or CI database.
 */

export type FinanceOverviewExtras = {
  /** Tunde's receipt moved to last month: its day and amount. */
  lastMonth: { receivedOn: string; amount: string }
  /** Adaeze's instalment now due in 3 days: its day and what's left on it. */
  dueSoon: { dueOn: string; amount: string }
}

export async function financeOverviewExtras(
  db: Db,
  organizationId: string,
): Promise<FinanceOverviewExtras> {
  assertLocalOnly({ ...env, CI: process.env.CI })
  const today = lagosTodayIso()
  const receivedOn = addDays(lagosMonthOf(today, -1).from, 9)
  const dueOn = addDays(today, 3)

  const tunde = await saleOn(db, organizationId, 'C-09')
  const [moved] = await db
    .select({ id: receipts.id, amount: receipts.amount })
    .from(receipts)
    .where(
      and(
        eq(receipts.organizationId, organizationId),
        eq(receipts.subscriptionId, tunde.id),
        eq(receipts.bankReference, 'FT-TB-05'),
      ),
    )
  if (!moved) throw new Error('Tunde Bakare has no FT-TB-05 receipt')

  const adaeze = await saleOn(db, organizationId, 'A-14')
  const next = (await scheduleOf(db, organizationId, adaeze.id, today)).find(
    (l) => l.status !== 'void' && new Decimal(l.paid).lt(l.amount) && l.dueOn > today,
  )
  if (!next) throw new Error('Adaeze Okonkwo has no instalment left to fall due')

  await db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`)
    await tx.execute(sql`update receipts set received_on = ${receivedOn}
      where organization_id = ${organizationId} and id = ${moved.id}`)
    await tx.execute(sql`update schedule_rows set due_on = ${dueOn}
      where organization_id = ${organizationId} and id = ${next.id}`)
    await tx.execute(sql`set local session_replication_role = origin`)
  })
  return {
    lastMonth: { receivedOn, amount: moved.amount },
    dueSoon: { dueOn, amount: new Decimal(next.amount).minus(next.paid).toFixed(2) },
  }
}
