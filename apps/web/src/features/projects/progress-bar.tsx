import type { ProjectRow } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { percentText, phaseText } from './project-words'

/**
 * The list's progress (board Projects): the current phase and %, over a thin bar. Blue while
 * on track, amber when behind schedule, emerald when every phase is done. The words say the same.
 */
export function ProgressBar({
  project,
}: {
  project: Pick<ProjectRow, 'progressPercent' | 'currentPhase' | 'schedule'>
}) {
  const pct = Math.min(100, Math.max(0, Number(project.progressPercent)))
  const fill =
    pct >= 100
      ? 'bg-status-emerald'
      : project.schedule.behind
        ? 'bg-status-amber'
        : 'bg-status-blue'
  return (
    <span className="flex min-w-0 flex-col gap-1.5">
      <span className="flex items-baseline justify-between gap-2 text-xs">
        <span className="truncate">{phaseText(project)}</span>
        <span
          className={cn(
            'shrink-0 font-semibold tabular-nums',
            project.schedule.behind && pct < 100 && 'text-status-amber-fg',
          )}
        >
          {percentText(project.progressPercent)}
        </span>
      </span>
      <span aria-hidden className="block h-1.5 overflow-hidden rounded-full bg-muted">
        <span className={cn('block h-full rounded-full', fill)} style={{ width: `${pct}%` }} />
      </span>
    </span>
  )
}
