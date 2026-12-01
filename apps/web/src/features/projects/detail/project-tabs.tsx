import { cn } from '@/lib/utils'
import type { ProjectTab } from './project-search'

const LABELS: Record<ProjectTab, string> = {
  plan: 'Plan & milestones',
  diary: 'Site diary',
  issues: 'Issues',
  activity: 'Activity',
}

type Props = {
  tabs: readonly ProjectTab[]
  current: ProjectTab
  onTab: (tab: ProjectTab) => void
  /** Hover or focus on Site diary or Issues starts their code. */
  onIntent: () => void
}

/**
 * The project's tabs (board ProjectDetail): Plan & milestones, then Site diary and Issues with
 * the diary, and Activity below 1024 px (a side column above). Phones scroll them sideways.
 */
export function ProjectTabs({ tabs, current, onTab, onIntent }: Props) {
  if (tabs.length < 2) return null
  return (
    <div
      role="tablist"
      aria-label="Project"
      className="-mx-4 -mb-2 flex gap-1 overflow-x-auto border-b px-4 sm:mx-0 sm:px-0"
    >
      {tabs.map((t) => (
        <button
          key={t}
          type="button"
          role="tab"
          aria-selected={current === t}
          onClick={() => onTab(t)}
          onPointerEnter={t === 'diary' || t === 'issues' ? onIntent : undefined}
          onFocus={t === 'diary' || t === 'issues' ? onIntent : undefined}
          className={cn(
            'min-h-11 shrink-0 whitespace-nowrap border-b-2 px-2.5 font-semibold text-[13px] outline-hidden transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring',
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
