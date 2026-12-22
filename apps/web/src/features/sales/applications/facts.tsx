import type { ReactNode } from 'react'
import { CARD, CARD_TITLE } from '@/features/contacts/contact-cards'

/**
 * A titled card of label and value rows (the buyer page's Details style, board BuyerProfile),
 * for the application review and "From their application".
 */
export function FactCard({
  id,
  title,
  aside,
  children,
}: {
  id: string
  title: string
  /** Beside the title: a quiet note or a badge. */
  aside?: ReactNode
  children: ReactNode
}) {
  return (
    <section aria-labelledby={id} className={CARD}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id={id} className={CARD_TITLE}>
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  )
}

export function Facts({ children }: { children: ReactNode }) {
  return <dl className="flex flex-col divide-y">{children}</dl>
}

/** One row; nothing when there's no value, so a card shows only what's known. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  if (children === null || children === undefined || children === '') return null
  return (
    <div className="flex flex-col gap-0.5 py-2 text-[13px] sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 font-medium wrap-anywhere sm:text-right">{children}</dd>
    </div>
  )
}
