import type { ProjectDetail } from '@vento/shared'
import { formatDate } from '@/lib/format'
import { cn } from '@/lib/utils'
import { hasBudget, revisedFromCompact } from '../costs/costs-words'
import { compactNaira, naira } from '../costs/money-words'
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
 * Progress, Budget (with BoQ and budget), Planned units, Handover. Phones: Progress across the top, the other two side by side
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

/** Budget (slice 3): "₦3.1bn", and "Revised from ₦3.05bn" once it moved from the original. */
export function budgetFact(costs: NonNullable<ProjectDetail['costs']>) {
  if (!hasBudget(costs.budget)) return { value: '—', note: 'No BoQ yet', title: undefined }
  const revised = revisedFromCompact(costs.budget, costs.originalTotal)
  return {
    value: compactNaira(costs.budget),
    note: revised ?? (costs.originalTotal ? 'Original budget' : 'From the BoQ'),
    title: naira(costs.budget),
  }
}

function FactGrid({ project, className }: { project: ProjectDetail; className?: string }) {
  const budget = project.costs ? budgetFact(project.costs) : null
  return (
    <dl
      className={cn(
        'grid grid-cols-2 gap-3',
        budget ? 'sm:grid-cols-4' : 'sm:grid-cols-3',
        className,
      )}
    >
      <Fact
        label="Progress"
        value={percentText(project.progressPercent)}
        note={`Planned ${percentText(project.plannedPercent)} by today`}
        amber={project.schedule.behind && showsSchedule(project)}
        className={budget ? undefined : 'max-sm:col-span-2'}
      />
      {budget && (
        <Fact label="Budget" value={budget.value} note={budget.note} title={budget.title} />
      )}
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

/** One fact: a label, a large value and a short note (the header's, and Budget vs actual's). */
export function Fact({
  label,
  value,
  note,
  amber,
  rose,
  title,
  className,
}: {
  label: string
  value: string
  note: string
  amber?: boolean
  /** Over budget: the note in rose. */
  rose?: boolean
  /** The full figure behind a compact one ("₦3,100,000,000"). */
  title?: string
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
      <dd className="font-heading font-semibold text-[19px] tabular-nums" title={title}>
        {value}
        {title && <span className="sr-only"> ({title})</span>}
      </dd>
      <dd
        className={cn(
          'text-xs tabular-nums',
          rose ? 'text-status-rose-fg' : amber ? 'text-status-amber-fg' : 'text-muted-foreground',
        )}
      >
        {note}
      </dd>
    </div>
  )
}
