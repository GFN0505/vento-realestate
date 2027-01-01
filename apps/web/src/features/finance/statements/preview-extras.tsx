import { Link } from '@tanstack/react-router'
import type { StatementField, StatementPreview } from '@vento/shared'
import { buttonVariants } from '@vento/ui/ui/button'
import { CircleCheckIcon } from 'lucide-react'
import { useMemo } from 'react'
import { type ImportDraft, stagedRows } from '@/features/import/import-draft'
import { statementFields } from './statement-fields'

const SAMPLE = 5
const th = 'h-9 px-3 text-left font-semibold text-muted-foreground text-xs first:pl-4 last:pr-4'
const td = 'px-3 py-2 align-top first:pl-4 last:pr-4'

/**
 * The file's first lines as mapped (board ImportWizard's row table): the person sees the date,
 * narration and money land in the right columns before anything is imported.
 */
export function PreviewSample({ draft }: { draft: ImportDraft<StatementField> | null }) {
  const rows = useMemo(
    () => (draft ? stagedRows(statementFields, draft).slice(0, SAMPLE) : []),
    [draft],
  )
  if (rows.length === 0) return null
  const signed = Boolean(draft?.mapping.amount)
  return (
    <div className="overflow-x-auto rounded-[10px] border bg-card">
      <table className="w-full min-w-[32rem] text-[13px]">
        <caption className="sr-only">The first lines as mapped</caption>
        <thead className="border-b bg-muted/40">
          <tr>
            <th scope="col" className={th}>
              Date
            </th>
            <th scope="col" className={th}>
              Narration
            </th>
            {signed ? (
              <th scope="col" className={`${th} text-right`}>
                Amount
              </th>
            ) : (
              <>
                <th scope="col" className={`${th} text-right`}>
                  Money in
                </th>
                <th scope="col" className={`${th} text-right`}>
                  Money out
                </th>
              </>
            )}
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((r) => (
            <tr key={r.rowNumber}>
              <td className={`${td} whitespace-nowrap tabular-nums`}>{r.cells.date}</td>
              <td className={`${td} max-w-[18rem] truncate`} title={r.cells.narration}>
                {r.cells.narration}
              </td>
              {signed ? (
                <td className={`${td} text-right tabular-nums`}>{r.cells.amount}</td>
              ) : (
                <>
                  <td className={`${td} text-right tabular-nums`}>{r.cells.credit}</td>
                  <td className={`${td} text-right tabular-nums`}>{r.cells.debit}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** A file that's all in already: nothing to import, and where those lines are. */
export function AlreadyImported({ p }: { p: StatementPreview }) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-[10px] border bg-card p-4 sm:p-5">
      <p role="status" className="flex items-center gap-2 font-medium text-sm">
        <CircleCheckIcon aria-hidden className="size-4 shrink-0 text-status-emerald-fg" />
        {p.alreadyImported === 1
          ? 'This line is already imported.'
          : `All ${p.alreadyImported.toLocaleString('en-NG')} lines are already imported.`}
      </p>
      {p.alreadyIn && (
        <Link
          to="/finance/bank-accounts/statements/$statementId"
          params={{ statementId: p.alreadyIn }}
          search={(prev) => ({ entity: prev.entity })}
          className={buttonVariants({ variant: 'outline', className: 'max-md:h-11' })}
        >
          Open statement
        </Link>
      )}
    </div>
  )
}
