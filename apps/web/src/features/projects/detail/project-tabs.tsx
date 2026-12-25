import { cn } from '@vento/ui/lib/utils'
import { useEffect, useRef } from 'react'
import type { ProjectTab } from './project-search'

const LABELS: Record<ProjectTab, string> = {
  plan: 'Plan & milestones',
  diary: 'Site diary',
  issues: 'Issues',
  boq: 'BoQ',
  budget: 'Budget vs actual',
  purchases: 'Purchases',
  units: 'Units',
  activity: 'Activity',
}

type Props = {
  tabs: readonly ProjectTab[]
  current: ProjectTab
  onTab: (tab: ProjectTab) => void
  /** Hover or focus on a lazy tab (any but Plan & milestones and Activity) starts its code. */
  onIntent: (tab: ProjectTab) => void
}

/**
 * The project's tabs (board ProjectDetail): Plan & milestones, then Site diary and Issues with
 * the diary, BoQ and Budget vs actual with BoQ and budget, Purchases with purchasing, Units with
 * Sales, and
 * Activity below 1024 px (a side column above). Phones scroll them sideways.
 */
export function ProjectTabs({ tabs, current, onTab, onIntent }: Props) {
  const list = useRef<HTMLDivElement>(null)
  // Phones scroll the tabs sideways: a tab opened from a link (Budget vs actual) comes into
  // view. Only the row scrolls, never the page.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs again when the tab changes; the DOM is read inside.
  useEffect(() => {
    const row = list.current
    const active = row?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (!row || !active || row.scrollWidth <= row.clientWidth) return
    const left =
      active.getBoundingClientRect().left - row.getBoundingClientRect().left + row.scrollLeft
    if (left < row.scrollLeft || left + active.offsetWidth > row.scrollLeft + row.clientWidth) {
      row.scrollLeft = Math.max(0, left - 16)
    }
  }, [current])
  if (tabs.length < 2) return null
  return (
    <div
      ref={list}
      role="tablist"
      aria-label="Project"
      className="-mx-4 -mb-2 flex gap-1 overflow-x-auto border-b px-4 sm:mx-0 sm:px-0"
    >
      {tabs.map((t) => (
        <button
          key={t}
          id={`project-tab-${t}`}
          type="button"
          role="tab"
          aria-selected={current === t}
          onClick={() => onTab(t)}
          onPointerEnter={t === 'plan' || t === 'activity' ? undefined : () => onIntent(t)}
          onFocus={t === 'plan' || t === 'activity' ? undefined : () => onIntent(t)}
          className={cn(
            'scroll-mt-[calc(var(--topbar-height)+1rem)] min-h-11 shrink-0 whitespace-nowrap border-b-2 px-2.5 font-semibold text-[13px] outline-hidden transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring',
            current === t
              ? 'border-brand text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          {LABELS[t]}
        </button>
      ))}
    </div>
  )
}
