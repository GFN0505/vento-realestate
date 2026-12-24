import type { MaterialRow } from '@vento/shared'
import { formatDayMonth } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
import { boqAverage, naira, trendWords } from './rates-words'

type History = MaterialRow['history']

/** Points across a box; plain numbers place the drawing only, never money arithmetic. */
function geometry(history: History, w: number, h: number, pad: number, reference: string | null) {
  const values = history.map((p) => Number(p.rate))
  const scale = reference === null ? values : [...values, Number(reference)]
  const min = Math.min(...scale)
  const max = Math.max(...scale)
  const span = max - min || 1
  const y = (v: number) => (max === min ? h / 2 : h - pad - ((v - min) / span) * (h - pad * 2))
  const step = values.length > 1 ? w / (values.length - 1) : 0
  const points = values
    .map((v, i) => `${(values.length > 1 ? i * step : w / 2).toFixed(1)},${y(v).toFixed(1)}`)
    .join(' ')
  const first = values[0] ?? 0
  const last = values.at(-1) ?? 0
  const tone =
    last > first
      ? 'text-status-rose'
      : last < first
        ? 'text-status-emerald'
        : 'text-muted-foreground'
  return {
    points,
    tone,
    single: values.length === 1,
    refY: reference === null ? null : y(Number(reference)),
  }
}

/** "₦8,300 on 10 Jun to ₦9,800 on 25 Nov": the hover title, first and last values. */
function span(history: History): string {
  const first = history[0]
  const last = history.at(-1)
  if (!first || !last) return ''
  return history.length === 1
    ? `${naira(last.rate)} on ${formatDayMonth(last.on)}`
    : `${naira(first.rate)} on ${formatDayMonth(first.on)} to ${naira(last.rate)} on ${formatDayMonth(last.on)}`
}

/**
 * The 6-month line (board MaterialRates): an inline SVG, rose when the latest is above the
 * first, emerald when below; an image to screen readers, named with the trend in words.
 * `large` (the material's sheet): full width, the BoQ rate as a dashed reference, and the
 * first and last prices labelled.
 */
export function Sparkline({
  history,
  boqRate = null,
  large = false,
  className,
}: {
  history: History
  boqRate?: string | null
  large?: boolean
  className?: string
}) {
  const words = trendWords(history)
  if (history.length === 0) {
    return (
      <span className={cn('text-muted-foreground', className)}>
        <span aria-hidden>—</span>
        <span className="sr-only">{words}</span>
      </span>
    )
  }
  const [w, h] = large ? [300, 80] : [110, 26]
  const g = geometry(history, w, h, large ? 6 : 3, large ? boqRate : null)
  const svg = (
    <svg
      role="img"
      aria-label={words}
      width={large ? undefined : w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio={large ? 'none' : undefined}
      className={cn(g.tone, large && 'h-20 w-full')}
    >
      <title>{span(history)}</title>
      {g.refY !== null && (
        <line
          x1={0}
          x2={w}
          y1={g.refY}
          y2={g.refY}
          className="text-muted-foreground"
          stroke="currentColor"
          strokeDasharray="4 4"
          vectorEffect="non-scaling-stroke"
        />
      )}
      {g.single ? (
        <circle cx={w / 2} cy={h / 2} r={2.5} fill="currentColor" />
      ) : (
        <polyline
          points={g.points}
          fill="none"
          stroke="currentColor"
          strokeWidth={large ? 2 : 1.6}
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  )
  if (!large) return <span className={cn('inline-flex', className)}>{svg}</span>
  const first = history[0]
  const last = history.at(-1)
  return (
    <figure className={cn('m-0 flex flex-col gap-1', className)}>
      {svg}
      <figcaption
        aria-hidden
        className="flex justify-between gap-3 text-muted-foreground text-xs tabular-nums"
      >
        <span>{first && `${formatDayMonth(first.on)} · ${naira(first.rate)}`}</span>
        {boqRate && <span>- - BoQ {boqAverage(boqRate)}</span>}
        <span className="font-semibold text-foreground">
          {last && `${formatDayMonth(last.on)} · ${naira(last.rate)}`}
        </span>
      </figcaption>
    </figure>
  )
}
