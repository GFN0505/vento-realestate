import type { FxRateRow } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { FX_COPY, rateText, statusDetail } from './fx-words'

/** Used (blue), Not used yet (slate) or Withdrawn (rose), with who and why under it. */
export function RateStatus({ r }: { r: FxRateRow }) {
  const detail = statusDetail(r)
  return (
    <span className="flex min-w-0 flex-col items-start gap-1">
      {r.withdrawn ? (
        <StatusBadge tone="rose">{FX_COPY.withdrawn}</StatusBadge>
      ) : r.used ? (
        <StatusBadge tone="blue">{FX_COPY.used}</StatusBadge>
      ) : (
        <StatusBadge tone="slate">{FX_COPY.notUsed}</StatusBadge>
      )}
      {detail && (
        <span
          className="line-clamp-2 text-muted-foreground text-xs [overflow-wrap:anywhere]"
          title={detail}
        >
          {detail}
        </span>
      )}
    </span>
  )
}

/** A withdrawn rate's figure, struck through (the badge says why, never the line alone). */
export function RateFigure({ r, className }: { r: FxRateRow; className?: string }) {
  const Tag = r.withdrawn ? 's' : 'span'
  return <Tag className={className}>{rateText(r.rate)}</Tag>
}
