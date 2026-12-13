import type {
  CreateSubscriptionInput,
  DiscountReason,
  FxRateSource,
  SubscriptionDraft,
} from '@vento/shared'
import type { Sale, SaleValues } from './sale-values'

/** The create call, exactly as the flow showed it. */
export function createInput(
  d: SubscriptionDraft,
  v: SaleValues,
  sale: Sale,
  ids: { unitId: string; contactId: string },
): CreateSubscriptionInput {
  const t = sale.template
  if (!d.priceList || !d.listPrice || !t || !sale.schedule) throw new Error('flow not ready')
  return {
    ...ids,
    priceListId: d.priceList.id,
    listPrice: d.listPrice,
    discount: v.discount.on
      ? {
          kind: v.discount.kind,
          value: v.discount.value,
          reason: v.discount.reason as DiscountReason,
          note: v.discount.note.trim() || null,
        }
      : null,
    currency: v.currency,
    fx:
      v.currency === 'NGN'
        ? null
        : { rate: v.fx.rate, source: v.fx.source as FxRateSource, date: v.fx.date },
    plan: {
      templateId: t.id,
      deposit:
        v.deposit.by === 'percent'
          ? { by: 'percent', percent: v.deposit.value }
          : { by: 'amount', amount: v.deposit.value },
      months: Number.parseInt(v.months || '0', 10),
      firstInstalmentOn: v.firstInstalmentOn || null,
    },
    scheduleDigest: sale.schedule.digest,
    emailLetter: v.emailLetter && Boolean(d.buyer?.emailMasked),
    approvalReason: sale.needsApproval ? v.approvalReason.trim() : null,
  }
}
