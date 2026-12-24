import { cn } from '@vento/ui/lib/utils'
import { vsBoq } from './rates-words'

/**
 * "↑ 14.0%" rose, "↓ 5.3%" emerald, "—" without a BoQ link: the arrow and the screen-reader
 * words ("above the BoQ rate") say it as well as the colour.
 */
export function VsBoq({ percent, className }: { percent: string | null; className?: string }) {
  const v = vsBoq(percent)
  return (
    <span
      className={cn(
        'font-semibold tabular-nums',
        v.tone === 'rose'
          ? 'text-status-rose-fg'
          : v.tone === 'emerald'
            ? 'text-status-emerald-fg'
            : 'text-muted-foreground',
        className,
      )}
    >
      {v.text}
      <span className="sr-only">{v.words}</span>
    </span>
  )
}
