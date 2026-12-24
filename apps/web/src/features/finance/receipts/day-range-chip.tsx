import { CalendarDaysIcon, XIcon } from 'lucide-react'
import { rangeText } from '../finance-words'

/**
 * The days Receipts is narrowed to (the overview's Collected opens this month), as one chip
 * that removes itself: "Received 1–23 Dec 2026 ×".
 */
export function DayRangeChip({
  from,
  to,
  onRemove,
}: {
  from: string | undefined
  to: string | undefined
  onRemove: () => void
}) {
  const text = rangeText(from, to)
  if (!text) return null
  return (
    <button
      type="button"
      onClick={onRemove}
      aria-label={`Remove dates: received ${text}`}
      className="inline-flex h-11 w-fit shrink-0 items-center gap-1.5 rounded-full border border-selected-border bg-selected px-3.5 font-semibold text-[13px] text-selected-foreground tabular-nums outline-hidden transition-colors hover:bg-selected/80 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:h-8"
    >
      <CalendarDaysIcon aria-hidden className="size-3.5" />
      Received {text}
      <XIcon aria-hidden className="size-3.5" />
    </button>
  )
}
