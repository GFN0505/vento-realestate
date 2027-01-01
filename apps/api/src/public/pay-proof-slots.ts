import { addressKey } from '@/lib/rate-limit'
import { requestScope } from '@/lib/request-scope'
import { hashPayToken } from '@/modules/finance/paystack/money/pay-links'

// Upload slots for "I've sent it" with a file (three ways to get paid B3b, security review S-M1,
// S-M2): taken only after the link has resolved to a company that takes files, so an unknown
// token costs nothing. One upload in flight per link, two per address (where per-address limits
// are on), two per company, and a few per instance: one company's stalled phones never block
// another's buyers. Per instance, as the application form's: a second API instance has its own.

export const PROOF_SLOTS_PER_ORG = 2
export const PROOF_SLOTS_IN_ALL = 8
const PER_ADDRESS = 2

export type ProofSlots = {
  /** The release, or why not: this link's first upload is still arriving, or it's busy. */
  take(token: string, organizationId: string): (() => void) | 'link' | 'busy'
}

export function createProofSlots(
  o: { perAddress: boolean; perOrg?: number; inAll?: number } = { perAddress: true },
): ProofSlots {
  const held = new Map<string, number>()
  let total = 0
  const perOrg = o.perOrg ?? PROOF_SLOTS_PER_ORG
  const inAll = o.inAll ?? PROOF_SLOTS_IN_ALL
  return {
    take(token, organizationId) {
      const link = `t:${hashPayToken(token).toString('base64url')}`
      if (held.has(link)) return 'link'
      const org = `o:${organizationId}`
      const address = o.perAddress ? `ip:${addressKey(requestScope().ip)}` : null
      if (total >= inAll || (held.get(org) ?? 0) >= perOrg) return 'busy'
      if (address && (held.get(address) ?? 0) >= PER_ADDRESS) return 'busy'
      const keys = address ? [link, org, address] : [link, org]
      for (const k of keys) held.set(k, (held.get(k) ?? 0) + 1)
      total += 1
      let released = false
      return () => {
        if (released) return
        released = true
        total -= 1
        for (const k of keys) {
          const left = (held.get(k) ?? 1) - 1
          if (left > 0) held.set(k, left)
          else held.delete(k)
        }
      }
    },
  }
}
