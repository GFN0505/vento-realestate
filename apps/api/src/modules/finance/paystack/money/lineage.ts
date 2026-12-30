import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'

// Which key, which gateway (Finance slice 12 plan §2 rule 3, decision 0087). A lineage is one
// Paystack account: its connections share `account_ref` and the gateway account. Calls use the
// lineage's live connection, else its newest replaced or disconnected one (a rotated key may no
// longer work at Paystack, *unverified*: a 401 then flags nothing, as only a live row is flagged,
// and the event backs off). The gateway is the lineage's, never a search of collection accounts.

export type Lineage = {
  organizationId: string
  entityId: string
  accountRef: string
  mode: 'test' | 'live'
}

export type LineageKey = {
  connectionId: string
  status: 'live' | 'replaced' | 'disconnected'
  /** The lineage's gateway: null only for a connection that never went live. */
  gatewayAccountId: string | null
  secretKey: { ciphertext: Buffer; keyId: string } | null
}

type Row = {
  id: string
  status: LineageKey['status']
  gateway_account_id: string | null
  secret_key_ciphertext: Buffer | null
  secret_key_key_id: string | null
}

/** The connection to call Paystack with for this lineage and mode, or null when it has none. */
export async function lineageKey(db: DbOrTx, l: Lineage): Promise<LineageKey | null> {
  const result = await db.execute<Row>(sql`
    select id, status::text as status, gateway_account_id, secret_key_ciphertext,
      secret_key_key_id
    from paystack_connections
    where organization_id = ${l.organizationId} and entity_id = ${l.entityId}
      and account_ref = ${l.accountRef} and mode = ${l.mode}
      and status in ('live', 'replaced', 'disconnected')
    order by (status = 'live') desc, (secret_key_ciphertext is not null) desc,
      created_at desc, id desc
    limit 1`)
  const r = result.rows[0]
  if (!r) return null
  // Every connection of a lineage names the same gateway (0120); the newest live one wins.
  const gateway = r.gateway_account_id ?? (await lineageGateway(db, l))
  return {
    connectionId: r.id,
    status: r.status,
    gatewayAccountId: gateway,
    secretKey:
      r.secret_key_ciphertext && r.secret_key_key_id
        ? { ciphertext: r.secret_key_ciphertext, keyId: r.secret_key_key_id }
        : null,
  }
}

async function lineageGateway(db: DbOrTx, l: Lineage): Promise<string | null> {
  const result = await db.execute<{ gateway_account_id: string }>(sql`
    select gateway_account_id from paystack_connections
    where organization_id = ${l.organizationId} and entity_id = ${l.entityId}
      and account_ref = ${l.accountRef} and gateway_account_id is not null
    order by created_at desc limit 1`)
  return result.rows[0]?.gateway_account_id ?? null
}
