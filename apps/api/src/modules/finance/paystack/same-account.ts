import type { PaystackMode } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import type { GatewayFailure, PaystackGateway } from '@/integrations/paystack/gateway'

// "Is this key on the same Paystack account as the company's last connection?" (plan §2 rule 3;
// decision 0087). Same account keeps the gateway, the buyers' virtual accounts and the webhook
// address. A different mode is always a different account. Otherwise the new key reads one of
// the company's virtual accounts, or failing that one of its Paystack customers: found is the
// same account, a 404 is a different one. With nothing to read, a key in the same mode counts as
// the same account.

/** Something of the company's that only its Paystack account can read. */
export type AccountProbe = { dedicatedAccountId: string | null; customerCode: string | null }

/**
 * What the company has at Paystack to read on a lineage: its newest virtual account with a
 * Paystack account id, else its newest with a customer code (one indexed read).
 */
export async function accountProbeOf(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
  accountRef?: string,
): Promise<AccountProbe | null> {
  const result = await tx.execute<{ account_id: string | null; customer_code: string | null }>(sql`
    select va.paystack_account_id as account_id, va.paystack_customer_code as customer_code
    from virtual_accounts va
    join paystack_connections c on c.organization_id = va.organization_id
      and c.id = va.connection_id
    where va.organization_id = ${organizationId} and va.entity_id = ${entityId}
      and va.paystack_customer_code is not null
      ${accountRef ? sql`and c.account_ref = ${accountRef}` : sql``}
    order by (va.paystack_account_id is not null) desc, (va.status = 'active') desc,
      va.updated_at desc, va.id desc
    limit 1`)
  const r = result.rows[0]
  return r ? { dedicatedAccountId: r.account_id, customerCode: r.customer_code } : null
}

/** Another company's lineage this new key might share a Paystack account with. */
export type OtherAccount = { entityId: string; name: string; probe: AccountProbe }

/** How many other companies' accounts a test reads at most (two calls each, at worst). */
const OTHER_PROBES = 5

/**
 * One probe per other company of the organization whose connection is (or was) live and whose
 * buyers have Paystack customers on it: a key that can read one is on that company's Paystack
 * account, so it is refused (one Paystack account per company, decision 0087). Live ones first.
 */
export async function otherAccountsOf(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
): Promise<OtherAccount[]> {
  const result = await tx.execute<{
    entity_id: string
    name: string
    account_id: string | null
    customer_code: string
  }>(sql`
    select l.entity_id, e.name, p.account_id, p.customer_code from (
      select distinct on (c.entity_id) c.entity_id, c.account_ref, c.status = 'live' as live
      from paystack_connections c
      where c.organization_id = ${organizationId} and c.entity_id <> ${entityId}
        and c.status in ('live', 'replaced', 'disconnected')
      order by c.entity_id, (c.status = 'live') desc, c.created_at desc
    ) l
    join entities e on e.organization_id = ${organizationId} and e.id = l.entity_id
    cross join lateral (
      select va.paystack_account_id as account_id, va.paystack_customer_code as customer_code
      from virtual_accounts va
      join paystack_connections m on m.organization_id = va.organization_id
        and m.id = va.connection_id
      where va.organization_id = ${organizationId} and va.entity_id = l.entity_id
        and m.account_ref = l.account_ref and va.paystack_customer_code is not null
      order by (va.paystack_account_id is not null) desc, va.updated_at desc, va.id desc
      limit 1) p
    order by l.live desc, lower(e.name)
    limit ${OTHER_PROBES}`)
  return result.rows.map((r) => ({
    entityId: r.entity_id,
    name: r.name,
    probe: { dedicatedAccountId: r.account_id, customerCode: r.customer_code },
  }))
}

/**
 * Whether the key's Paystack account can read the probe, as `sameAccountOf` reads it: `true`
 * found, `false` a 404, or the failure (a 401, or Paystack didn't answer).
 */
export async function canRead(
  gateway: PaystackGateway,
  probe: AccountProbe,
): Promise<boolean | GatewayFailure> {
  if (probe.dedicatedAccountId) {
    const r = await gateway.fetchDedicatedAccount(probe.dedicatedAccountId)
    if (r.ok) return true
    if (r.kind === 'not_found') return false
    if (r.kind === 'rejected' || !probe.customerCode) return r
  }
  return probe.customerCode ? readCustomer(gateway, probe.customerCode) : false
}

async function readCustomer(
  gateway: PaystackGateway,
  code: string,
): Promise<boolean | GatewayFailure> {
  const r = await gateway.fetchCustomer(code)
  if (r.ok) return true
  if (r.kind === 'not_found') return false
  return r
}

export type SameAccount =
  | { ok: true; same: boolean }
  /** The new key was refused (401), or Paystack didn't answer: nothing is stored. */
  | { ok: false; failure: GatewayFailure }

export async function sameAccountOf(
  gateway: PaystackGateway,
  previous: { mode: PaystackMode },
  mode: PaystackMode,
  probe: AccountProbe | null,
): Promise<SameAccount> {
  if (previous.mode !== mode) return { ok: true, same: false }
  if (probe?.dedicatedAccountId) {
    const r = await gateway.fetchDedicatedAccount(probe.dedicatedAccountId)
    if (r.ok) return { ok: true, same: true }
    if (r.kind === 'not_found') return { ok: true, same: false }
    if (r.kind === 'rejected' || !probe.customerCode) return { ok: false, failure: r }
  }
  if (probe?.customerCode) {
    const r = await gateway.fetchCustomer(probe.customerCode)
    if (r.ok) return { ok: true, same: true }
    if (r.kind === 'not_found') return { ok: true, same: false }
    return { ok: false, failure: r }
  }
  return { ok: true, same: true }
}
