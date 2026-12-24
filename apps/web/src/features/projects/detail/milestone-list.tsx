import type { ProjectDetail } from '@vento/shared'
import { PHASE_LABELS } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { Button } from '@vento/ui/ui/button'
import { ChevronRightIcon, PaperclipIcon, PlusIcon } from 'lucide-react'
import { milestoneBadge, milestoneDates } from '../project-words'

type Props = {
  project: ProjectDetail
  today: string
  /** Opens the milestone sheet; null when the viewer can't edit. */
  onOpen: ((milestoneId?: string) => void) | null
  onIntent: () => void
}

/**
 * Milestones under the Gantt, grouped by phase: name, dates ("30 Nov → 12 Dec"), status in words
 * (never colour alone), and how many files of evidence it has. Each opens its sheet.
 */
export function MilestoneList({ project, today, onOpen, onIntent }: Props) {
  const byPhase = project.phases
    .map((phase) => ({ phase, items: project.milestones.filter((m) => m.phaseId === phase.id) }))
    .filter((g) => g.items.length > 0)

  return (
    <section aria-labelledby="milestones-title" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <h2 id="milestones-title" className="font-heading font-semibold text-[15px]">
          Milestones
        </h2>
        {onOpen && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => onOpen()}
            onPointerEnter={onIntent}
            onFocus={onIntent}
            className="max-md:h-11"
          >
            <PlusIcon aria-hidden />
            Add milestone
          </Button>
        )}
      </div>
      {byPhase.length === 0 ? (
        <p className="py-2 text-[13px] text-muted-foreground">
          No milestones yet. A milestone marks a point you'll check, like "Roof slab · Block C".
        </p>
      ) : (
        byPhase.map(({ phase, items }) => (
          <div key={phase.id} className="flex flex-col">
            <h3 className="pt-2 pb-1 font-semibold text-[11px] text-muted-foreground uppercase tracking-[0.04em]">
              {PHASE_LABELS[phase.phase]}
            </h3>
            <ul className="flex flex-col">
              {items.map((m) => {
                const badge = milestoneBadge(m)
                const row = (
                  <>
                    <span className="min-w-0 flex-[1_1_12rem] font-medium text-[13px]">
                      {m.name}
                    </span>
                    <span className="w-32 text-muted-foreground text-xs tabular-nums">
                      {milestoneDates(m, today)}
                    </span>
                    <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                    {m.evidence.length > 0 && (
                      <span className="flex items-center gap-1 text-muted-foreground text-xs">
                        <PaperclipIcon aria-hidden className="size-3.5" />
                        {m.evidence.length}
                        <span className="sr-only">evidence files</span>
                      </span>
                    )}
                    {onOpen && (
                      <ChevronRightIcon
                        aria-hidden
                        className="ml-auto size-4 shrink-0 text-muted-foreground"
                      />
                    )}
                    {m.afterHandover && (
                      <span className="basis-full text-status-amber-fg text-xs">
                        Forecast is after the planned handover
                      </span>
                    )}
                  </>
                )
                const cls =
                  'flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 border-t py-2.5 text-left'
                return (
                  <li key={m.id}>
                    {onOpen ? (
                      <button
                        type="button"
                        onClick={() => onOpen(m.id)}
                        onPointerEnter={onIntent}
                        className={`${cls} w-full rounded-sm outline-hidden hover:bg-muted/40 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring`}
                      >
                        {row}
                      </button>
                    ) : (
                      <div className={cls}>{row}</div>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        ))
      )}
    </section>
  )
}
