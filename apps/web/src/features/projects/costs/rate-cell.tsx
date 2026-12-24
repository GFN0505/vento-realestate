import type { BoqItemRow } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { rateNews } from './boq-words'

/** The material's latest price under the BoQ rate, rose when dearer, emerald when cheaper. */
export function RateNews({ item, className }: { item: BoqItemRow; className?: string }) {
  const news = rateNews(item)
  if (!news) return null
  return (
    <span
      className={cn(
        'block font-semibold text-xs tabular-nums',
        news.change.tone === 'rose'
          ? 'text-status-rose-fg'
          : news.change.tone === 'emerald'
            ? 'text-status-emerald-fg'
            : 'text-muted-foreground',
        className,
      )}
    >
      {news.text}
    </span>
  )
}
