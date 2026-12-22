import { type BudgetView, PHASE_LABELS } from '@vento/shared'
import { COSTS_COPY, overWords, revisedFromCompact } from './costs-words'
import { compactNaira, differs, isPositive, naira } from './money-words'

type Figures = BudgetView['totals']

/** The tab's four facts: Budget, Committed, Actual, Remaining (compact, the full figure behind). */
export function budgetFacts(t: Figures) {
  const over = overWords(t.overBy)
  return [
    {
      label: 'Budget',
      value: compactNaira(t.budget),
      title: naira(t.budget),
      note:
        revisedFromCompact(t.budget, t.originalBudget) ??
        (t.originalBudget ? 'Original budget' : 'From the BoQ'),
    },
    {
      label: 'Committed',
      value: compactNaira(t.committed),
      title: naira(t.committed),
      note: 'Ordered, not yet delivered',
    },
    {
      label: 'Actual',
      value: compactNaira(t.actual),
      title: naira(t.actual),
      note: 'Delivered to site',
    },
    {
      label: 'Remaining',
      value: compactNaira(t.remaining),
      title: naira(t.remaining),
      note:
        over ??
        (t.usedPercent && isPositive(t.spent) ? `${t.usedPercent}% used` : 'Nothing spent yet'),
      rose: over !== null,
    },
  ]
}

export type BarRow = {
  key: string
  name: string
  /** Widths in % of the widest phase: geometry only, never money. */
  spentWidth: number
  budgetAt: number
  over: string | null
  headline: string
  details: string
}

/** Each phase's bar and words. The longest budget (or spend) fills the track. */
export function budgetBars(view: BudgetView): BarRow[] {
  const scale = Math.max(1, ...view.phases.flatMap((p) => [Number(p.budget), Number(p.spent)]))
  return view.phases.map((p) => {
    const parts = [
      p.originalBudget !== null && differs(p.originalBudget, p.budget)
        ? `Original ${naira(p.originalBudget)}`
        : null,
      `${naira(p.committed)} committed`,
      `${naira(p.actual)} actual`,
      isPositive(p.remaining) || !p.overBy ? `${naira(p.remaining)} left` : null,
    ]
    return {
      key: p.phaseId,
      name: PHASE_LABELS[p.phase],
      spentWidth: (Number(p.spent) / scale) * 100,
      budgetAt: (Number(p.budget) / scale) * 100,
      over: overWords(p.overBy),
      headline: isPositive(p.budget)
        ? `${naira(p.spent)} of ${naira(p.budget)}`
        : COSTS_COPY.noBudget,
      details: parts.filter(Boolean).join(' · '),
    }
  })
}
