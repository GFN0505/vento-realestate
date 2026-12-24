import type { BudgetView } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { budgetBars } from './budget-values'
import { isPositive, naira } from './money-words'

/**
 * Per phase (board ProjectDetail, budget bars): name · a bar of what's spent against the budget
 * marker, rose with "₦28,000,000 over · +5.1%" once over · the figures in words, so nothing
 * relies on the bar. Phones: one card-like row per phase, the bar under the name.
 */
export function BudgetBars({ view, caption }: { view: BudgetView; caption: string | null }) {
  const rows = budgetBars(view)
  const t = view.totals
  // Before any spend: empty tracks, no legend, and one caption saying why (UI re-check N2).
  const spentAny = isPositive(t.spent)
  return (
    <section
      aria-label="By phase"
      className="flex flex-col gap-4 rounded-lg border bg-card p-4 sm:p-5"
    >
      {spentAny && (
        <div aria-hidden className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground text-xs">
          <span className="flex items-center gap-1.5">
            <span className="h-3 w-0.5 bg-foreground" />
            Budget
          </span>
          <span className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm bg-primary" />
            Spent
          </span>
          <span className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm bg-status-rose" />
            Over budget
          </span>
        </div>
      )}
      {caption && <p className="text-muted-foreground text-sm">{caption}</p>}
      <ul className="flex flex-col divide-y">
        {rows.map((row) => (
          <li
            key={row.key}
            className="grid gap-x-8 gap-y-1.5 py-3 lg:grid-cols-[minmax(0,1fr)_minmax(16rem,20rem)] lg:items-center"
          >
            <span className="flex flex-col gap-1.5">
              <span className="font-medium text-sm">{row.name}</span>
              <span aria-hidden className="relative block h-3 rounded-full bg-muted">
                {spentAny && (
                  <>
                    <span
                      className={cn(
                        'absolute inset-y-0 left-0 rounded-full',
                        row.over ? 'bg-status-rose' : 'bg-primary',
                      )}
                      style={{ width: `${row.spentWidth}%` }}
                    />
                    <span
                      className="absolute inset-y-0 w-0.5 bg-foreground"
                      style={{ left: `${row.budgetAt}%` }}
                    />
                  </>
                )}
              </span>
            </span>
            <span className="flex flex-col text-xs tabular-nums lg:items-end">
              <span className="font-semibold text-sm">
                {row.over && <span className="text-status-rose-fg">{row.over} · </span>}
                {row.headline}
              </span>
              <span className="text-muted-foreground">{row.details}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="flex flex-wrap justify-between gap-2 border-t pt-3 font-semibold text-sm tabular-nums">
        <span>Total</span>
        <span>
          {naira(t.spent)} of {naira(t.budget)} ·{' '}
          <span className={t.overBy ? 'text-status-rose-fg' : 'text-status-emerald-fg'}>
            {t.overBy ? `${naira(t.overBy.amount)} over` : `${naira(t.remaining)} remaining`}
          </span>
        </span>
      </p>
    </section>
  )
}
