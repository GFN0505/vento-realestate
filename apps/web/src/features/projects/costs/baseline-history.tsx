import type { BudgetView } from '@vento/shared'
import { EllipsisIcon, HistoryIcon } from 'lucide-react'
import { useId } from 'react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { menuTrigger } from '@/features/land/detail/menu-trigger'
import { baselineLine, CHANGE_COPY } from './budget-change-words'
import { naira } from './money-words'

/**
 * *Original budget* (decision 0038): every version, newest first, with who kept or superseded
 * it, when and why: "v2 · ₦3,100,000,000" / "Superseded 3 Dec 2026 by Olumide Bankole ·
 * “QS re-measured the frame”". Owners get ⋯ **Supersede original budget**. With one version and
 * nothing to do, the line under the bars already says it all, so this stays away.
 */
/** The card shows: two or more versions, or someone who can supersede. */
export const showsBaselineHistory = (view: BudgetView) =>
  view.baselines.length > 1 || (view.baselines.length === 1 && view.canSupersede)

export function BaselineHistory({
  view,
  onSupersede,
}: {
  view: BudgetView
  onSupersede: () => void
}) {
  const id = useId()
  const versions = view.baselines
  if (!showsBaselineHistory(view)) return null
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-3 rounded-lg border bg-card p-4 sm:px-5"
    >
      <div className="flex items-center justify-between gap-3">
        <h3 id={id} className="font-heading font-semibold">
          {CHANGE_COPY.originalBudget}
        </h3>
        {view.canSupersede && (
          <DropdownMenu>
            <DropdownMenuTrigger aria-label={CHANGE_COPY.moreBudgetActions} className={menuTrigger}>
              <EllipsisIcon aria-hidden className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-56">
              <DropdownMenuItem onSelect={onSupersede} className="max-md:min-h-11">
                <HistoryIcon aria-hidden />
                {CHANGE_COPY.supersede}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <ol className="flex flex-col divide-y text-sm">
        {versions.map((b, i) => (
          <li key={b.version} className="flex flex-col gap-0.5 py-2.5 first:pt-0 last:pb-0">
            <span className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="font-medium tabular-nums">
                v{b.version} · {naira(b.total)}
              </span>
              {i === 0 && (
                <span className="text-muted-foreground text-xs">{CHANGE_COPY.current}</span>
              )}
            </span>
            <span className="text-muted-foreground text-xs">
              {baselineLine(b)}
              {b.reason && <span className="wrap-anywhere"> · “{b.reason}”</span>}
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}
