import { cn } from '@vento/ui/lib/utils'

/** Segment shades for the per-company bar, in the bar's order; the legend names each. */
const SHADES = ['bg-brand', 'bg-brand/60', 'bg-brand/35', 'bg-status-slate'] as const

type Row = { entityId: string; name: string; count: number }

/** The bar's segments: the three largest companies, then the rest as one. */
function segments(rows: readonly Row[]) {
  const top = rows.slice(0, 3).map((r) => ({ key: r.entityId, name: r.name, count: r.count }))
  const rest = rows.slice(3)
  if (rest.length === 0) return top
  const others = rest.reduce((n, r) => n + r.count, 0)
  return [...top, { key: 'others', name: `${rest.length} more`, count: others }]
}

/**
 * A Land & title tile under *All companies*: each company's share, and a legend naming every
 * segment in the same order and shade (the bar itself is decoration; the legend is what's read).
 */
export function CompanyBar({ rows }: { rows: readonly Row[] }) {
  const parts = segments(rows)
  const total = parts.reduce((n, r) => n + r.count, 0)
  return (
    <div className="flex flex-col gap-1.5">
      <span aria-hidden className="flex h-1.5 gap-0.5 overflow-hidden rounded-full">
        {parts.map((r, i) => (
          <span
            key={r.key}
            className={cn('h-full', SHADES[i])}
            style={{ width: `${(r.count / total) * 100}%` }}
          />
        ))}
      </span>
      <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground tabular-nums">
        {parts.map((r, i) => (
          <span key={r.key} className="flex min-w-0 max-w-full items-center gap-1">
            <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', SHADES[i])} />
            <span className="min-w-0 truncate">{r.name}</span>
            <span className="shrink-0 font-medium text-foreground">{r.count}</span>
          </span>
        ))}
      </span>
    </div>
  )
}
