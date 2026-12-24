import type { ProjectDetail } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { ganttOf } from './gantt-values'

/**
 * Plan & milestones' Gantt-lite (board ProjectDetail): a CSS grid, no chart library. Each phase
 * has its planned bar (muted) filled to its % done, blue, emerald when done, amber only when
 * behind; a violet today line. It fits the page from 1280 px; narrower, the box scrolls sideways
 * (never the page) with the phase names and the month row's first cell held at the left, and
 * the keyboard can scroll it too.
 */
export function PlanGantt({ project, today }: { project: ProjectDetail; today: string }) {
  const gantt = ganttOf(project, today)
  const dated = gantt.bars.some((b) => b.planned)
  return (
    <figure className="m-0 flex flex-col gap-2">
      <figcaption className="sr-only">Phases against the plan</figcaption>
      <section
        aria-label="Phases timeline"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a box that scrolls sideways must be reachable by keyboard (WCAG 2.1.1).
        tabIndex={0}
        className="overflow-x-auto overflow-y-hidden rounded-md outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
      >
        <div className="min-w-[560px] pb-6">
          <div className="grid grid-cols-[124px_1fr] items-end pb-1.5">
            <span className="sticky left-0 z-10 bg-card font-semibold text-[11px] text-muted-foreground uppercase tracking-[0.04em]">
              Phase
            </span>
            <div aria-hidden className="relative h-4">
              {gantt.months.map((m) => (
                <span
                  key={`${m.label}${m.left}`}
                  className="absolute text-[10px] text-muted-foreground tabular-nums"
                  style={{ left: `${m.left}%` }}
                >
                  {m.label}
                </span>
              ))}
            </div>
          </div>
          <ul className="relative">
            {gantt.bars.map((bar) => (
              <li
                key={bar.id}
                className="grid min-h-[38px] grid-cols-[124px_1fr] items-center border-t"
              >
                <span className="sticky left-0 z-10 truncate bg-card pr-2 font-medium text-[13px]">
                  {bar.label}
                </span>
                <div className="relative h-[38px]">
                  <span className="sr-only">{bar.text}</span>
                  {bar.planned ? (
                    <span
                      aria-hidden
                      className={cn(
                        'absolute top-[11px] flex h-4 overflow-hidden rounded-[5px] border bg-muted',
                        bar.behind && 'border-status-amber',
                      )}
                      style={{ left: `${bar.planned.left}%`, width: `${bar.planned.width}%` }}
                    >
                      <span
                        className={cn(
                          'h-full',
                          bar.percent >= 100
                            ? 'bg-status-emerald'
                            : bar.behind
                              ? 'bg-status-amber'
                              : 'bg-status-blue',
                        )}
                        style={{ width: `${bar.percent}%` }}
                      />
                    </span>
                  ) : null}
                  <span
                    aria-hidden
                    className={cn(
                      'absolute top-3 whitespace-nowrap font-semibold text-[11px] tabular-nums',
                      bar.behind ? 'text-status-amber-fg' : 'text-muted-foreground',
                    )}
                    style={{
                      left: bar.planned
                        ? `calc(${Math.min(bar.planned.left + bar.planned.width, 88)}% + 6px)`
                        : '0',
                    }}
                  >
                    {bar.percent}%{bar.planned ? '' : ' · no dates yet'}
                  </span>
                </div>
              </li>
            ))}
            {gantt.today !== null && (
              <li
                aria-hidden
                className="pointer-events-none absolute inset-y-0 right-0 left-[124px]"
              >
                <span
                  className="absolute inset-y-0 w-0.5 bg-brand"
                  style={{ left: `${gantt.today}%` }}
                />
                <span
                  className="absolute -bottom-5 -translate-x-1/2 rounded-full bg-primary px-1.5 font-semibold text-[10px] text-primary-foreground leading-4"
                  style={{ left: `${gantt.today}%` }}
                >
                  Today
                </span>
              </li>
            )}
          </ul>
        </div>
      </section>
      {!dated && (
        <p className="pt-2 text-[13px] text-muted-foreground">
          Add planned dates to see the phases on a timeline.
        </p>
      )}
    </figure>
  )
}
