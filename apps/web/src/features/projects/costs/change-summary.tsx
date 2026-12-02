import type { ChangeSummary } from './budget-change-words'

/**
 * The *Send for approval* sheet's summary of a BoQ change (decision 0038): why it needs
 * approval, what it is, and what it does to the budget.
 */
export function ChangeSummaryView({ note, summary }: { note: string; summary: ChangeSummary }) {
  return (
    <>
      <p className="text-muted-foreground">{note}</p>
      <p className="wrap-anywhere font-semibold">{summary.title}</p>
      <ul className="flex list-disc flex-col gap-1 pl-5 text-muted-foreground tabular-nums">
        {summary.lines.map((line) => (
          <li key={line} className="wrap-anywhere">
            {line}
          </li>
        ))}
      </ul>
    </>
  )
}
