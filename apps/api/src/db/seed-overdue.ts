import { randomUUID } from 'node:crypto'
import { addDays, lagosTodayIso, logCallInput } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { createMemoryTransport } from '@/email/transports/memory'
import { env } from '@/env'
import { assertLocalOnly } from '@/lib/local-only'
import { sendManual } from '@/modules/payments/seam'
import { logCall } from '@/modules/sales/calls/calls.service'
import type { Storage } from '@/storage'
import type { DbOrTx } from './client'
import { paymentReminders, salesCalls } from './schema'
import { TUNDE_CALL } from './seed-overdue-data'
import { saleOn } from './seed-receipts'
import { type Person, seedContextOf } from './seed-subscriptions'

// The golden thread's overdue chase (Sales slice 7 plan §7), through the real services with a
// fixed clock: yesterday Grace sent Tunde Bakare a reminder (Send reminder; its email stays in
// memory, never sent), and today she logs a call in which he promised to pay today. So Home's
// "promised to pay today" never rots, and today's Send reminder in J-SAL-04 isn't refused as
// "reminded today". Automatic reminders stay off, as for a new customer. Run after
// seed-allocations.ts. Idempotent per day; a re-seed on a later day does that day's (calls and
// reminders are append-only).

export type OverdueSeedInput = {
  organizationId: string
  grace: Person
  storage: Storage
  today?: string
}

export async function seedOverdue(
  db: DbOrTx,
  input: OverdueSeedInput,
): Promise<{ calls: number; reminders: number }> {
  assertLocalOnly({ ...env, CI: process.env.CI })
  const today = input.today ?? lagosTodayIso()
  const sale = await saleOn(db, input.organizationId, TUNDE_CALL.unit)
  const grace = await seedContextOf(db, { ...input, grace: input.grace })
  const yesterday = addDays(today, -1)
  const [reminded] = await db
    .select({ id: paymentReminders.id })
    .from(paymentReminders)
    .where(
      and(eq(paymentReminders.subscriptionId, sale.id), eq(paymentReminders.sentOn, yesterday)),
    )
    .limit(1)
  // Yesterday at 10:00 Lagos, through the real service: the reminder guard dates reminders by the
  // database's Lagos day, so the seed sets the test clock for this transaction only (0081).
  const reminders = reminded
    ? 0
    : await db.transaction(async (tx) => {
        await tx.execute(sql`select set_config('vento.reminders_today', ${yesterday}, true)`)
        const out = await sendManual(
          { ...grace, db: tx },
          createMemoryTransport(),
          { subscriptionIds: [sale.id], requestKey: randomUUID() },
          new Date(`${yesterday}T10:00:00+01:00`),
        )
        await tx.execute(sql`select set_config('vento.reminders_today', '', true)`)
        return out.sent
      })
  const [called] = await db
    .select({ id: salesCalls.id })
    .from(salesCalls)
    .where(
      and(
        eq(salesCalls.organizationId, input.organizationId),
        eq(salesCalls.subscriptionId, sale.id),
        eq(salesCalls.promiseOn, today),
      ),
    )
    .limit(1)
  if (called) return { calls: 0, reminders }
  await logCall(
    grace,
    logCallInput.parse({
      subscriptionId: sale.id,
      outcome: TUNDE_CALL.outcome,
      promiseOn: today,
      note: TUNDE_CALL.note,
    }),
    today,
  )
  return { calls: 1, reminders }
}
