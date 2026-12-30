import { Button } from '@vento/ui/ui/button'
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react'
import { shiftMonth } from './taxes-search'
import { TAXES_COPY } from './taxes-words'

type Props = {
  /** "2026-12". */
  month: string
  label: string
  /** The Lagos today's month: nothing later can hold WHT. */
  latest: string
  onPick: (month: string) => void
}

/**
 * The month (plan §7: "December 2026", previous and next). The label is a live region, so moving
 * with the arrows says where you are; next stops at this month.
 */
export function MonthPicker({ month, label, latest, onPick }: Props) {
  const atLatest = month >= latest
  return (
    // biome-ignore lint/a11y/useSemanticElements: two buttons and a label, not a form.
    <div role="group" aria-label="Month" className="flex items-center gap-1">
      <Button
        variant="outline"
        size="icon"
        aria-label={TAXES_COPY.previousMonth}
        onClick={() => onPick(shiftMonth(month, -1))}
        className="max-md:size-11"
      >
        <ChevronLeftIcon aria-hidden />
      </Button>
      <p
        aria-live="polite"
        className="min-w-36 px-2 text-center font-semibold text-sm tabular-nums"
      >
        {label}
      </p>
      <Button
        variant="outline"
        size="icon"
        aria-label={TAXES_COPY.nextMonth}
        // Focusable while off, so the group reads the same whichever month it's on.
        aria-disabled={atLatest || undefined}
        onClick={() => {
          if (!atLatest) onPick(shiftMonth(month, 1))
        }}
        className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50 max-md:size-11"
      >
        <ChevronRightIcon aria-hidden />
      </Button>
    </div>
  )
}
