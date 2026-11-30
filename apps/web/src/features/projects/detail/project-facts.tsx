import type { ProjectDetail } from '@vento/shared'
import { formatDate } from '@/lib/format'
import { cn } from '@/lib/utils'
import { percentText, showsSchedule } from '../project-words'

/**
 * Progress, Planned units, Handover. Phones: Progress across the top, the other two side by side
 * under it, so the three stay one short block.
 */
export function ProjectFacts({ project }: { project: ProjectDetail }) {
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      <Fact
        label="Progress"
        value={percentText(project.progressPercent)}
        note={`Planned ${percentText(project.plannedPercent)} by today`}
        amber={project.schedule.behind && showsSchedule(project)}
        className="max-sm:col-span-2"
      />
      <Fact
        label="Planned units"
        value={project.plannedUnits?.toLocaleString('en-NG') ?? '—'}
        note={project.areas.length ? `${project.areas.length} areas` : 'No areas yet'}
      />
      <Fact
        label="Handover"
        value={project.plannedHandoverOn ? formatDate(project.plannedHandoverOn) : '—'}
        note={
          project.plannedStartOn
            ? `From ${formatDate(project.plannedStartOn)}`
            : 'Dates not set yet'
        }
      />
    </dl>
  )
}

function Fact({
  label,
  value,
  note,
  amber,
  className,
}: {
  label: string
  value: string
  note: string
  amber?: boolean
  className?: string
}) {
  return (
    <div
      className={cn(
        'flex min-w-0 flex-col gap-1 rounded-[10px] border bg-card px-4 py-3 sm:py-3.5',
        className,
      )}
    >
      <dt className="font-semibold text-muted-foreground text-xs">{label}</dt>
      <dd className="font-heading font-semibold text-[19px] tabular-nums">{value}</dd>
      <dd
        className={cn(
          'text-xs tabular-nums',
          amber ? 'text-status-amber-fg' : 'text-muted-foreground',
        )}
      >
        {note}
      </dd>
    </div>
  )
}
