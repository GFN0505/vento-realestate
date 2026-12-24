import { cn } from '@vento/ui/lib/utils'
import { type ReactNode, useId } from 'react'

type Props = {
  /** Plain words; a module may pass a shorter phone form with the full label for screen readers. */
  label: ReactNode
  /** A 16px glyph, e.g. `<Landmark className="size-4" strokeWidth={1.9} />`; it may load late. */
  icon: ReactNode
  /** The number. Omit until the module that owns it ships: the tile shows a quiet placeholder. */
  value?: ReactNode
  /** One short line under the value: "1 stalled over 90 days". */
  detail?: ReactNode
  /** Replaces the empty baseline once the module has something to draw (a breakdown bar). */
  chart?: ReactNode
  className?: string
}

/**
 * A role-home number (boards HomeSales, HomeFinance…): an icon in a tinted square, the label and
 * a large tabular value over a soft chart area. With no value yet it shows a refined placeholder
 * and an empty baseline: never a made-up figure or a fake trend.
 */
export function StatCard({ label, icon, value, detail, chart, className }: Props) {
  const empty = value === undefined
  const wash = useId()
  return (
    <div
      className={cn(
        'relative flex min-h-[128px] flex-col overflow-hidden rounded-xl border bg-card p-4 sm:min-h-[136px] sm:p-5',
        className,
      )}
    >
      <div className="flex items-start gap-2.5 sm:items-center">
        <span
          aria-hidden
          className="flex size-8 shrink-0 items-center justify-center rounded-lg tile-gradient text-tile-icon"
        >
          {icon}
        </span>
        <span className="line-clamp-2 min-w-0 font-medium text-[13px] text-muted-foreground leading-tight">
          {label}
        </span>
      </div>
      <div className="mt-3 font-heading font-semibold text-[28px] tabular-nums leading-none tracking-[-0.02em]">
        {empty ? (
          // Quiet words, not a bar: a bar read as a skeleton that never finished (UI review U8).
          <span className="font-medium font-sans text-[13px] text-muted-foreground tracking-normal">
            Not live yet
          </span>
        ) : (
          value
        )}
      </div>
      {detail && (
        <div className="mt-2 min-w-0 text-[12px] text-muted-foreground tabular-nums leading-snug">
          {detail}
        </div>
      )}
      {chart ? <div className="mt-auto pt-3">{chart}</div> : <Baseline id={wash} />}
    </div>
  )
}

/** The chart area: an empty baseline over a faint brand wash, ready for a real trend. */
function Baseline({ id }: { id: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 200 48"
      preserveAspectRatio="none"
      className="-mx-4 sm:-mx-5 -mb-4 sm:-mb-5 mt-auto h-10 w-[calc(100%+2rem)] text-brand sm:w-[calc(100%+2.5rem)]"
    >
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity="0.1" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect x="0" y="30" width="200" height="18" fill={`url(#${id})`} />
      <line
        x1="0"
        x2="200"
        y1="30"
        y2="30"
        stroke="currentColor"
        strokeOpacity="0.28"
        strokeDasharray="2 4"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}
