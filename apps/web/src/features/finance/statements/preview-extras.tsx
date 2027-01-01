import { Link } from '@tanstack/react-router'
import {
  lagosTodayIso,
  readStatementRow,
  type StatementField,
  type StatementPreview,
  styleOf,
} from '@vento/shared'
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
    // The server's own row reader: a row with no amount (a title, "0.00" both sides, "-", the
    // closing row) is left out here as Import leaves it out.
    () => {
      if (!draft) return []
      const style = styleOf(draft.mapping)
      const today = lagosTodayIso()
      return stagedRows(statementFields, draft)
        .filter((r) => readStatementRow(r.cells, style, today).kind !== 'no_amount')
        .slice(0, SAMPLE)
    },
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

/** A file that's all in already: nothing new to import, nothing left to fix. */
export const allImported = (p: Pick<StatementPreview, 'lines' | 'alreadyImported' | 'blocking'>) =>
  p.lines === 0 && p.alreadyImported > 0 && p.blocking === 0

/**
 * "Leave this import?" guards a started import (a file chosen or rows sent), but not while it
 * commits, and not a file that's all in already: there is nothing to lose by leaving it.
 */
export const guardsLeaving = (o: { committing: boolean; allIn: boolean; started: boolean }) =>
  !o.committing && !o.allIn && o.started

/**
 * A file that's all in already says so; the step bar's **Open statement** (in place of a dead
 * "Import 0 lines") goes to where those lines are.
 */
export function AlreadyImported({ p }: { p: StatementPreview }) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-[10px] border bg-card p-4 sm:p-5">
      <p role="status" className="flex items-center gap-2 font-medium text-sm">
        <CircleCheckIcon aria-hidden className="size-4 shrink-0 text-status-emerald-fg" />
        {p.alreadyImported === 1
          ? 'This line is already imported.'
          : `All ${p.alreadyImported.toLocaleString('en-NG')} lines are already imported.`}
      </p>
      <p className="text-[13px] text-muted-foreground">Nothing new to import from this file.</p>
    </div>
  )
}

/** The step bar's primary when the file is all in: the statement those lines are on. */
export function OpenStatement({ statementId }: { statementId: string }) {
  return (
    <Link
      to="/finance/bank-accounts/statements/$statementId"
      params={{ statementId }}
      search={(prev) => ({ entity: prev.entity })}
      className={buttonVariants({ className: 'max-md:h-11' })}
    >
      Open statement
    </Link>
  )
}
