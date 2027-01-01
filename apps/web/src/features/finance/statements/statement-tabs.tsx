import { STATEMENT_TAB_LABELS, STATEMENT_TABS, type StatementTab } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'

const tabClass =
  'inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-2.5 font-semibold text-[13px] tabular-nums outline-hidden transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring'

/**
 * The statement's tabs (board PaymentMatching's tab strip): *Exact · 31* · *Check · 4* ·
 * *Unmatched · 6* · *Debits · 1* · *Done · 0*. In the address, so Back and a shared link keep
 * them; the strip scrolls sideways on a narrow phone.
 */
export function StatementTabs({
  counts,
  tab,
  onTab,
}: {
  counts: Readonly<Record<StatementTab, number>>
  tab: StatementTab
  onTab: (tab: StatementTab) => void
}) {
  return (
    <nav aria-label="Statement lines by tab" className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <ul className="flex gap-1 border-b">
        {STATEMENT_TABS.map((t) => {
          const on = t === tab
          return (
            <li key={t}>
              <button
                type="button"
                aria-current={on ? 'page' : undefined}
                onClick={() => onTab(t)}
                className={cn(
                  tabClass,
                  on
                    ? 'border-brand text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground',
                )}
              >
                {STATEMENT_TAB_LABELS[t]}
                <span className={cn('font-medium', !on && 'text-muted-foreground')}>
                  · {counts[t].toLocaleString('en-NG')}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
