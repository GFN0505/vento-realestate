import type { ProjectDetail } from '@vento/shared'
import { formatDate } from '@/lib/format'
import { cn } from '@/lib/utils'
import { percentText, showsSchedule } from '../project-words'

/** The phone's one line on the site tabs: "46% · Behind 12 days · Handover 29 Jul 2027". */
export function compactFactsParts(project: ProjectDetail): { text: string; amber?: boolean }[] {
  const parts: { text: string; amber?: boolean }[] = [
    { text: percentText(project.progressPercent) },
  ]
  if (showsSchedule(project) && project.schedule.behind) {
    const days = project.schedule.daysBehind
    parts.push({
      text: days ? `Behind ${days} ${days === 1 ? 'day' : 'days'}` : 'Behind schedule',
      amber: true,
    })
  }
  if (project.plannedHandoverOn) {
    parts.push({ text: `Handover ${formatDate(project.plannedHandoverOn)}` })
  }
  return parts
}

/**
 * Progress, Planned units, Handover. Phones: Progress across the top, the other two side by side
 * under it, so the three stay one short block. `compact` (the Site diary and Issues tabs): below
 * md, one line instead, so the first entry or issue shows without scrolling.
 */
export function ProjectFacts({ project, compact }: { project: ProjectDetail; compact?: boolean }) {
  return (
    <>
      {compact && (
        <p className="text-[13px] text-muted-foreground tabular-nums md:hidden">
          {compactFactsParts(project).map((part, i) => (
            <span key={part.text} className={cn(part.amber && 'font-medium text-status-amber-fg')}>
              {i > 0 && <span className="text-muted-foreground"> · </span>}
              {part.text}
            </span>
          ))}
        </p>
      )}
      <FactGrid project={project} className={cn(compact && 'max-md:hidden')} />
    </>
  )
}

function FactGrid({ project, className }: { project: ProjectDetail; className?: string }) {
  return (
    <dl className={cn('grid grid-cols-2 gap-3 sm:grid-cols-3', className)}>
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
