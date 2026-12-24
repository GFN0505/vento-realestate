import type { ProjectRow } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { milestoneBadge, nextMilestoneLine } from './project-words'

/** "Roof slab · Block C · 30 Nov → 12 Dec" over its status ("12 days late", never colour alone). */
export function NextMilestone({
  project,
  today,
  badge: withBadge = true,
}: {
  project: ProjectRow
  today: string
  /** Off where a "Behind · 12 days" chip beside it already says it. */
  badge?: boolean
}) {
  const m = project.nextMilestone
  const line = nextMilestoneLine(project, today)
  if (!m) return <span className="text-muted-foreground text-xs">{line}</span>
  // The row's days late come from the schedule when this is its most overdue milestone.
  const daysLate = m.status === 'late' ? project.schedule.daysBehind : null
  const badge = milestoneBadge({ status: m.status, daysLate })
  return (
    <span className="flex min-w-0 flex-col items-start gap-1">
      <span className="max-w-full truncate text-xs" title={line}>
        {line}
      </span>
      {withBadge && m.status !== 'scheduled' && (
        <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
      )}
    </span>
  )
}
