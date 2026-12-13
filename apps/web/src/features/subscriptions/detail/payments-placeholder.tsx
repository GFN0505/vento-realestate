import { type Currency, moneyText, type SubscriptionDetail } from '@vento/shared'
import { CARD, CARD_TITLE } from '@/features/contacts/contact-cards'

/**
 * Payments (board SubscriptionDetail): the receipts on this subscription, each with its PDF, and
 * **Record receipt** arrive with payments slice 2's web (PR 7). Until then the card says what's
 * been received, so nobody wonders where the money went.
 */
export function PaymentsPlaceholder({ s }: { s: SubscriptionDetail }) {
  const received = moneyText(s.money.received, s.money.currency as Currency)
  return (
    <section aria-labelledby="payments-card" className={CARD}>
      <h2 id="payments-card" className={CARD_TITLE}>
        Payments
      </h2>
      <p className="text-[13px] text-muted-foreground">
        {s.money.received === '0.00'
          ? 'Nothing received yet. Receipts and their PDFs will be listed here.'
          : `${received} received so far. Receipts and their PDFs will be listed here.`}
      </p>
    </section>
  )
}
