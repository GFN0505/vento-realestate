import type { StatementProblem } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { Button } from '@vento/ui/ui/button'
import { LoaderCircleIcon } from 'lucide-react'
import { useState } from 'react'
import { STATEMENT_COPY } from './statement-words'

type Props = {
  problems: readonly StatementProblem[]
  onSkip: (rowNumber: number, skip: boolean) => Promise<void>
}

/**
 * Rows that can't be read (plan §2 rule 2): the row, why, and **Skip row** (or **Keep row** to
 * take the skip back). Nothing is edited here: a bank's figure is evidence, so a wrong file is
 * fixed at the bank's export, never in Vento Real Estate.
 */
export function StatementProblems({ problems, onSkip }: Props) {
  const [busy, setBusy] = useState<number | null>(null)
  if (problems.length === 0) return null
  const open = problems.filter((p) => !p.skipped).length
  return (
    <section aria-labelledby="statement-problems" className="flex flex-col gap-2">
      <h3 id="statement-problems" className="font-heading font-semibold text-sm">
        {open > 0
          ? open === 1
            ? "1 line can't be read. Skip it or fix the file."
            : `${open} lines can't be read. Skip them or fix the file.`
          : 'Lines skipped'}
      </h3>
      <ul className="divide-y overflow-hidden rounded-[10px] border bg-card">
        {problems.map((p) => (
          <li key={p.rowNumber} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
            <span className="shrink-0 font-medium text-sm tabular-nums">Row {p.rowNumber}</span>
            <span className="min-w-0 flex-1 text-[13px] text-muted-foreground [overflow-wrap:anywhere]">
              {p.message}
            </span>
            {p.skipped && <StatusBadge tone="slate">Skipped</StatusBadge>}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy !== null}
              aria-busy={busy === p.rowNumber || undefined}
              aria-label={`${p.skipped ? STATEMENT_COPY.unskip : STATEMENT_COPY.skipRow} ${p.rowNumber}`}
              onClick={async () => {
                setBusy(p.rowNumber)
                try {
                  await onSkip(p.rowNumber, !p.skipped)
                } finally {
                  setBusy(null)
                }
              }}
              className="max-md:h-11"
            >
              {busy === p.rowNumber && <LoaderCircleIcon aria-hidden className="animate-spin" />}
              {p.skipped ? STATEMENT_COPY.unskip : STATEMENT_COPY.skipRow}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}
