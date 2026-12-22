import { type BudgetView, Decimal, PHASE_LABELS } from '@vento/shared'
import { naira } from './money-words'

/** The figures the owner confirms: what each phase's original budget becomes. */
export type ShownFigures = {
  total: string
  phases: readonly {
    phaseId: string
    phase: BudgetView['phases'][number]['phase']
    budget: string
    /** The phase's original budget now: what superseding replaces. */
    original: string | null
  }[]
}

export const figuresOf = (view: BudgetView): ShownFigures => ({
  total: view.totals.budget,
  phases: view.phases.map(({ phaseId, phase, budget, originalBudget }) => ({
    phaseId,
    phase,
    budget,
    original: originalBudget,
  })),
})

/** Two amounts by value ("3100000000.00" and "3100000000" are the same figure). */
export const sameMoney = (a: string | undefined, b: string) =>
  a !== undefined && new Decimal(a).eq(b)

/** The same total split the same way (what `expectedPhases` asks the server). */
export function sameFigures(a: ShownFigures, b: ShownFigures): boolean {
  if (!sameMoney(a.total, b.total) || a.phases.length !== b.phases.length) return false
  const before = new Map(a.phases.map((p) => [p.phaseId, p.budget]))
  return b.phases.every((p) => sameMoney(before.get(p.phaseId), p.budget))
}

/**
 * Each phase's budget as it becomes its original, inside the supersede confirm; a phase whose
 * budget differs from its original says "was ₦…", so the owner sees what changes. After the BoQ
 * moved (`stale`), a phase that moved meanwhile is marked "changed just now", so "Check the new
 * figures" has something to check even when the total didn't move.
 */
export function SupersedeFigures({
  figures,
  before,
}: {
  figures: ShownFigures
  /** The figures shown before catching up, when the BoQ moved meanwhile. */
  before: ShownFigures | null
}) {
  const shownBefore = new Map(before?.phases.map((p) => [p.phaseId, p.budget]))
  return (
    <dl className="flex flex-col gap-1 rounded-[10px] border bg-muted/40 px-3.5 py-2.5 text-[13px] tabular-nums">
      {figures.phases.map((p) => {
        const differs = !sameMoney(p.original ?? '0', p.budget)
        const moved = before !== null && !sameMoney(shownBefore.get(p.phaseId), p.budget)
        return (
          <div key={p.phaseId} className="flex flex-wrap justify-between gap-x-3">
            <dt className="text-muted-foreground">
              {PHASE_LABELS[p.phase]}
              {moved && (
                <span className="ml-1.5 font-semibold text-status-amber-fg text-xs">
                  changed just now
                </span>
              )}
            </dt>
            <dd className="font-medium">
              {naira(p.budget)}
              {differs && (
                <span className="ml-1.5 font-normal text-muted-foreground text-xs">
                  was {naira(p.original ?? '0')}
                </span>
              )}
            </dd>
          </div>
        )
      })}
    </dl>
  )
}
