import { cn } from '@vento/ui/lib/utils'
import { TrendingDownIcon, TrendingUpIcon } from 'lucide-react'
import { differenceText, isGain, isLoss } from './revaluation-words'

/**
 * A difference with its sign and the word, in the success (gain) or danger (loss) shade: never
 * colour alone (plan §7).
 */
export function Difference({
  amount,
  stacked = false,
  className,
}: {
  amount: string
  /** The word under the amount (a narrow table column); otherwise on one line. */
  stacked?: boolean
  className?: string
}) {
  const gain = isGain(amount)
  const loss = isLoss(amount)
  const Icon = loss ? TrendingDownIcon : TrendingUpIcon
  const text = differenceText(amount)
  if (stacked && (gain || loss)) {
    const cut = text.lastIndexOf(' ')
    return (
      <span
        className={cn(
          'inline-flex flex-col items-end font-medium tabular-nums',
          gain ? 'text-status-emerald-fg' : 'text-status-rose-fg',
          className,
        )}
      >
        <span className="inline-flex items-center gap-1">
          <Icon aria-hidden className="size-3.5 shrink-0" />
          {text.slice(0, cut)}
        </span>
        {/* The space keeps "+₦378,000.00 gain" one phrase for screen readers and copying. */}
        <span className="text-xs"> {text.slice(cut + 1)}</span>
      </span>
    )
  }
  return (
    <span
      className={cn(
        'inline-flex items-center justify-end gap-1 font-medium tabular-nums',
        gain && 'text-status-emerald-fg',
        loss && 'text-status-rose-fg',
        !gain && !loss && 'text-muted-foreground',
        className,
      )}
    >
      {(gain || loss) && <Icon aria-hidden className="size-3.5 shrink-0" />}
      {text}
    </span>
  )
}
