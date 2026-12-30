import type { PaystackMode } from '@vento/shared'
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
 * What the company has at Paystack to read. Virtual accounts arrive with slice 11 PR 3 (its
 * `virtual_accounts` table); until then a company has nothing to read, so a key in the same mode
 * counts as the same account. PR 3 reads its newest active row here (one indexed read).
 */
export async function accountProbeOf(
  _tx: DbOrTx,
  _organizationId: string,
  _entityId: string,
): Promise<AccountProbe | null> {
  return null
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
