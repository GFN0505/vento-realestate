import { dueDateText, type SubscriptionDraft } from '@vento/shared'

/** The buyer's KYC as the flow shows it; null without Compliance view. */
export function kycLine(buyer: NonNullable<SubscriptionDraft['buyer']>): string | null {
  const k = buyer.kyc
  if (!k) return null
  if (k.idExpired)
    return 'ID expired. The offer can be made; it goes active once a new ID is verified.'
  switch (k.status) {
    case 'verified':
      return `KYC verified${k.decidedOn ? ` ${dueDateText(k.decidedOn)}` : ''}`
    case 'pending':
      return 'KYC pending verification. The offer goes active once it is verified.'
    case 'flagged':
      return "KYC flagged. The offer can be made but won't go active until it's cleared."
    default:
      return 'KYC not collected. Add it later: the offer goes active once it is verified.'
  }
}

/** "Phase 2 prices · current since 1 Nov 2026". */
export function listLine(d: SubscriptionDraft): string | null {
  return d.priceList
    ? `${d.priceList.name} · current since ${dueDateText(d.priceList.since)}`
    : null
}
