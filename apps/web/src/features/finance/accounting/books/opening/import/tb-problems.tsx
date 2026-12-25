import type { TrialBalanceProblem } from '@vento/shared'
import { Alert, AlertDescription, AlertTitle } from '@vento/ui/ui/alert'
import { CircleAlertIcon } from 'lucide-react'
import { TB_LABELS, type TbField } from './tb-fields'

const labelOf = (field: string) => TB_LABELS[field as TbField] ?? field

/** At most this many rows listed; the count says how many in all. */
const SHOWN = 50

/**
 * The rows to fix before anything is saved (plan §8): "Row 14 · Account code: 6150 isn't on for
 * Victoria Gardens Dev. Ltd." One problem per line, in file order.
 */
export function TbProblems({ problems }: { problems: readonly TrialBalanceProblem[] }) {
  const rows = new Set(problems.map((p) => p.row)).size
  return (
    <div className="flex flex-col gap-3">
      <Alert variant="destructive">
        <CircleAlertIcon aria-hidden />
        <AlertTitle>
          {rows === 1 ? '1 row needs fixing' : `${rows.toLocaleString('en-NG')} rows need fixing`}
        </AlertTitle>
        <AlertDescription>
          Nothing was saved. Fix these in your file and choose it again, or change the columns.
        </AlertDescription>
      </Alert>
      <ul className="divide-y rounded-[10px] border bg-card text-sm">
        {problems.slice(0, SHOWN).map((p) => (
          <li
            key={`${p.row}-${p.field}-${p.message}`}
            className="flex flex-col gap-0.5 px-3.5 py-2.5 sm:flex-row sm:gap-3"
          >
            <span className="shrink-0 font-semibold tabular-nums sm:w-36">
              Row {p.row} · {labelOf(p.field)}
            </span>
            <span className="min-w-0 text-muted-foreground">{p.message}</span>
          </li>
        ))}
      </ul>
      {problems.length > SHOWN && (
        <p className="text-muted-foreground text-sm">
          And {(problems.length - SHOWN).toLocaleString('en-NG')} more.
        </p>
      )}
    </div>
  )
}
