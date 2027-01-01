import { subscriptionRef } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { subscriptions } from '@/db/schema'
import { TODAY } from '@/modules/sales/sales.test-world'
import type { withRollback } from '@/test/db'
import type { StatementsWorld } from './statements.test-world'

// Shared by the gap tests: a sale's SUB number, a settlement row as slice 13 stores it, and the
// raw writes that move a date the services would not let a test choose.

export type Tx = Parameters<Parameters<typeof withRollback>[0]>[0]

export async function subRef(tx: Tx, id: string) {
  const [s] = await tx
    .select({ number: subscriptions.number })
    .from(subscriptions)
    .where(eq(subscriptions.id, id))
  return subscriptionRef(s?.number ?? 0)
}

/** Runs `query` with triggers off: only to set up a state a test needs. */
export async function asReplica(tx: Tx, query: ReturnType<typeof sql>) {
  await tx.execute(sql`set local session_replication_role = replica`)
  const out = await tx.execute(query)
  await tx.execute(sql`set local session_replication_role = origin`)
  return out
}

export async function settlement(
  tx: Tx,
  w: StatementsWorld,
  o: { naira?: string; on?: string; account?: string; check?: string } = {},
) {
  const amount = o.naira ?? '2462500.00'
  const r = await asReplica(
    tx,
    sql`insert into paystack_settlements (organization_id, entity_id, connection_id, account_ref,
        mode, paystack_id, currency, total_processed, total_fees, total_amount, effective_amount,
        settled_on, bank_account_id, gateway_account_id, payments, expected, difference, "check")
      values (${w.org.id}, ${w.victoria.id}, gen_random_uuid(), gen_random_uuid(), 'test',
        ${String(Math.floor(Math.random() * 1e9))}, 'NGN', 2500000, 37500, 2462500, ${amount},
        ${o.on ?? TODAY}, ${o.account ?? w.wema}, gen_random_uuid(), 1, ${amount}, 0,
        ${o.check ?? 'agrees'})
      returning id`,
  )
  return (r.rows[0] as { id: string }).id
}
