import { type Currency, moneyText, type RefundQuoteView } from '@vento/shared'
import { CircleDotIcon } from 'lucide-react'
import { END_COPY } from './ending-words'

/** The server's refund line, which states the terms' figure. */
const REFUND_LINE = /^A refund of .+ is recorded for Finance to pay\.$/

/**
 * *What happens* (board CancelSubscription's "Unit after termination", plan §6): the server's
 * lines in order, e.g. "C-09 becomes available at today's list price, ₦121,000,000.00.",
 * "The allocation and its letter are withdrawn.", "Unpaid instalments stop.". The refund line
 * follows **Change deduction** (review, PR 8).
 */
export function EndEffects({
  id,
  effects,
  refund,
}: {
  id: string
  effects: readonly string[]
  /** The refund as the sheet now works it out, so a changed deduction shows here too. */
  refund: Pick<RefundQuoteView, 'due' | 'currency'> | null
}) {
  if (effects.length === 0) return null
  const lines = effects.map((line) =>
    refund && REFUND_LINE.test(line)
      ? `A refund of ${moneyText(refund.due, refund.currency as Currency)} is recorded for Finance to pay.`
      : line,
  )
  return (
    <section aria-labelledby={`${id}-effects`} className="flex flex-col gap-2">
      <h3 id={`${id}-effects`} className="font-heading font-semibold text-[15px]">
        {END_COPY.effects}
      </h3>
      <ul className="flex flex-col gap-1.5 text-[13px]">
        {lines.map((line) => (
          <li key={line} className="flex items-start gap-2">
            <CircleDotIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-pretty">{line}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
