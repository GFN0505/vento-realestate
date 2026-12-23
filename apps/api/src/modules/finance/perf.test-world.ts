import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { collectionAccounts } from '@/db/schema'
import {
  registerWorld,
  soldRow,
  stage,
} from '@/modules/sales/register-import/register-import.test-world'

// The Finance slice 1 performance world (plan §6, §8): 2,000 active sales committed through the
// register import (six months in, ₦30m of ₦85m paid, so every one is behind and one instalment
// falls due today: about 50,000 schedule rows) and 20,000 receipts over the last 60 days, ten a
// sale. Committed, not rolled back: run alone, on demand.

export const SALES = 2_000
export const RECEIPTS_PER_SALE = 10

export async function financePerfWorld(db: DbOrTx) {
  const w = await registerWorld(db)
  const c = w.client()
  const rows = Array.from({ length: SALES }, (_, i) =>
    soldRow(i + 1, { paidToDate: '₦30,000,000' }),
  )
  const jobId = await stage(c, w.vg.id, rows)
  await c.sales.registerImport.check({ jobId })
  await c.sales.registerImport.commit({ jobId })
  const [account] = await db
    .insert(collectionAccounts)
    .values({
      organizationId: w.org.id,
      entityId: w.victoria.id,
      bankCode: '035',
      bankName: 'Wema Bank',
      accountName: 'Collections',
      accountNumber: '0123456789',
      currency: 'NGN',
      createdByUserId: w.org.owner.id,
    })
    .returning({ id: collectionAccounts.id })
  if (!account) throw new Error('no account')
  // Test-only bulk receipts (replica role: no allocation or ledger seam; the read doesn't need
  // them), spread over this month and last.
  await db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`)
    await tx.execute(sql`
      insert into receipts (organization_id, entity_id, subscription_id, contact_id, kind, number,
        received_on, amount, currency, amount_ngn, method, collection_account_id,
        recorded_by_user_id, snapshot)
      select s.organization_id, s.entity_id, s.id, s.contact_id, 'receipt',
        100000 + row_number() over (order by s.id, g), current_date - ((g * 7 + s.number) % 60),
        250000, 'NGN', 250000, 'bank_transfer', ${account.id}, ${w.org.owner.id}, '{}'::jsonb
      from subscriptions s cross join generate_series(1, ${RECEIPTS_PER_SALE}) g
      where s.organization_id = ${w.org.id}`)
  })
  await db.execute(sql`analyze`)
  return w
}

/** p95 of `runs` timed calls, in ms. */
export async function p95(runs: number, work: () => Promise<unknown>): Promise<number> {
  const times: number[] = []
  for (let i = 0; i < runs; i++) {
    const started = performance.now()
    await work()
    times.push(performance.now() - started)
  }
  times.sort((a, b) => a - b)
  return times[Math.ceil(runs * 0.95) - 1] ?? Number.POSITIVE_INFINITY
}
