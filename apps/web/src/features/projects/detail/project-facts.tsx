import type { ProjectDetail } from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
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
 * Progress, Budget (with BoQ and budget), Planned units (Units once Sales has them), Handover; with purchasing (slice 4,
 * spec *Detail* facts) Budget becomes **Budget used** and **Committed** joins it. Phones:
 * Progress across the top, the others side by side under it. `compact` (the Site diary and
 * Issues tabs): below md, one line instead, so the first entry or issue shows without scrolling.
 */
export function ProjectFacts({
  project,
  compact,
  purchasing = false,
}: {
  project: ProjectDetail
  compact?: boolean
  /** `projects.procurement`: committed and actual are real (the API sends ₦0 without it). */
  purchasing?: boolean
}) {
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
      <FactGrid
        project={project}
        purchasing={purchasing}
        className={cn(compact && 'max-md:hidden')}
      />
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

/** Kobo from the API's 2-dp text, for the sum and % below (no floats, no decimal library). */
const kobo = (amount: string) => {
  const [w = '0', f = ''] = amount.split('.')
  return BigInt(`${w}${`${f}00`.slice(0, 2)}`)
}
const money = (k: bigint) => `${k / BigInt(100)}.${(k % BigInt(100)).toString().padStart(2, '0')}`

/**
 * Budget used (slice 4): spent (committed + actual, as Budget vs actual counts it) and its share
 * of the budget, "₦1.2bn" · "39% of ₦3.1bn"; rose once over.
 */
export function budgetUsedFact(costs: NonNullable<ProjectDetail['costs']>) {
  const spent = kobo(costs.committed) + kobo(costs.actual)
  const budget = kobo(costs.budget)
  const percent = budget > BigInt(0) ? (spent * BigInt(100) + budget / BigInt(2)) / budget : null
  return {
    value: compactNaira(money(spent)),
    title: naira(money(spent)),
    note:
      percent === null ? 'No BoQ yet' : `${percent.toString()}% of ${compactNaira(costs.budget)}`,
    rose: spent > budget && budget > BigInt(0),
  }
}

/** Committed (slice 4): approved POs not yet received, "₦186m" · "On open POs". */
export function committedFact(costs: NonNullable<ProjectDetail['costs']>) {
  return {
    value: compactNaira(costs.committed),
    title: naira(costs.committed),
    note: 'On open POs',
  }
}

function FactGrid({
  project,
  purchasing,
  className,
}: {
  project: ProjectDetail
  purchasing: boolean
  className?: string
}) {
  const costs = project.costs
  const used = costs && purchasing ? budgetUsedFact(costs) : null
  const budget = costs && !used ? budgetFact(costs) : null
  return (
    <dl
      className={cn(
        'grid grid-cols-2 gap-3',
        used ? 'sm:grid-cols-3 lg:grid-cols-5' : budget ? 'sm:grid-cols-4' : 'sm:grid-cols-3',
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
      {used && costs && (
        <>
          <Fact label="Budget used" {...used} />
          <Fact label="Committed" {...committedFact(costs)} />
        </>
      )}
      {project.units ? (
        // Sales slice 1: once units exist, the real count replaces the plan.
        <Fact
          label="Units"
          value={project.units.total.toLocaleString('en-NG')}
          note={`${project.units.sold.toLocaleString('en-NG')} sold`}
        />
      ) : (
        <Fact
          label="Planned units"
          value={project.plannedUnits?.toLocaleString('en-NG') ?? '—'}
          note={project.areas.length ? `${project.areas.length} areas` : 'No areas yet'}
        />
      )}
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
