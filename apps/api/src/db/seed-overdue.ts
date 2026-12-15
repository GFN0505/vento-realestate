import { lagosTodayIso, logCallInput } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { env } from '@/env'
import { assertLocalOnly } from '@/lib/local-only'
import { logCall } from '@/modules/sales/calls/calls.service'
import type { Storage } from '@/storage'
import type { DbOrTx } from './client'
import { salesCalls } from './schema'
import { TUNDE_CALL } from './seed-overdue-data'
import { saleOn } from './seed-receipts'
import { type Person, seedContextOf } from './seed-subscriptions'

// The golden thread's overdue chase (Sales slice 7 plan §7), through the real service: Grace logs
// a call to Tunde Bakare, who promised to pay today. Dated the seed day, so Home's "promised to
// pay today" never rots. Run after seed-allocations.ts. Idempotent per day: a promise already
// made today is left alone; a re-seed on a later day logs today's (calls are append-only).

export type OverdueSeedInput = {
  organizationId: string
  grace: Person
  storage: Storage
  today?: string
}

export async function seedOverdue(db: DbOrTx, input: OverdueSeedInput): Promise<{ calls: number }> {
  assertLocalOnly({ ...env, CI: process.env.CI })
  const today = input.today ?? lagosTodayIso()
  const sale = await saleOn(db, input.organizationId, TUNDE_CALL.unit)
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
  if (called) return { calls: 0 }
  const grace = await seedContextOf(db, { ...input, grace: input.grace })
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
  return { calls: 1 }
}
