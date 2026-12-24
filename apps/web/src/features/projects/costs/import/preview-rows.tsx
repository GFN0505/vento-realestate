import { type BoqImportRow, PHASE_LABELS, type ProjectDetail } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import { Fragment } from 'react'
import { naira } from '../money-words'
import { RowFixes } from './boq-fixes'
import { PreviewCell } from './preview-cell'
import { hasFixes } from './row-actions'
import type { ImportFixes } from './use-fixes'

type Props = {
  rows: readonly BoqImportRow[]
  project: ProjectDetail
  /** Without fixes the rows only read: an approver's look at a waiting import (decision 0038). */
  fixes?: ImportFixes
}

/** "Ready", "Needs fixing", "Heading", "Subtotal skipped", "Skipped": in words and colour. */
function badge(row: BoqImportRow) {
  if (row.kind === 'heading') return { tone: 'slate' as const, label: 'Heading' }
  if (row.kind === 'subtotal') return { tone: 'slate' as const, label: 'Subtotal skipped' }
  if (row.status === 'needs_fix') return { tone: 'amber' as const, label: 'Needs fixing' }
  if (row.status === 'skipped') return { tone: 'slate' as const, label: 'Skipped' }
  return { tone: 'emerald' as const, label: 'Ready' }
}

const th =
  'h-10 px-3 text-left align-middle font-semibold text-muted-foreground text-xs uppercase tracking-[0.04em] first:pl-4 last:pr-4'
const td = 'px-3 py-2 align-top first:pl-4 last:pr-4'

/** Desktop: Row · Phase · Description · Unit · Qty · Rate · Amount · Status, fixes under a row. */
export function PreviewTable({ rows, project, fixes }: Props) {
  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <table className="w-full min-w-[60rem] text-sm">
        <caption className="sr-only">Rows in the file</caption>
        <thead className="border-b bg-muted/40">
          <tr>
            <th scope="col" className={cn(th, 'w-14')}>
              Row
            </th>
            <th scope="col" className={cn(th, 'w-36')}>
              Phase
            </th>
            <th scope="col" className={cn(th, 'min-w-64')}>
              Description
            </th>
            <th scope="col" className={cn(th, 'w-28')}>
              Unit
            </th>
            <th scope="col" className={cn(th, 'w-30 text-right')}>
              Qty
            </th>
            <th scope="col" className={cn(th, 'w-36 text-right')}>
              Rate
            </th>
            <th scope="col" className={cn(th, 'w-36 text-right')}>
              Amount
            </th>
            <th scope="col" className={cn(th, 'w-36')}>
              Status
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const b = badge(row)
            const showFixes = fixes !== undefined && hasFixes(row, fixes.kept.has(row.rowNumber))
            return (
              <Fragment key={row.rowNumber}>
                <tr
                  data-import-row={row.rowNumber}
                  data-needs-fix={row.status === 'needs_fix' || undefined}
                  className={cn('border-t', row.kind === 'heading' && 'bg-muted/40 font-semibold')}
                >
                  <th
                    scope="row"
                    tabIndex={-1}
                    data-row-heading
                    className={cn(
                      td,
                      'text-left font-normal text-muted-foreground tabular-nums outline-hidden focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-solid',
                    )}
                  >
                    {row.rowNumber}
                  </th>
                  <td className={td}>{row.phase ? PHASE_LABELS[row.phase] : '—'}</td>
                  <td className={td}>
                    <PreviewCell row={row} field="description" fixes={fixes} />
                  </td>
                  <td className={td}>
                    <PreviewCell row={row} field="unit" fixes={fixes} />
                  </td>
                  <td className={cn(td, 'text-right tabular-nums')}>
                    <PreviewCell row={row} field="quantity" fixes={fixes} />
                  </td>
                  <td className={cn(td, 'text-right tabular-nums')}>
                    <PreviewCell row={row} field="rate" fixes={fixes} />
                  </td>
                  <td className={cn(td, 'text-right font-medium tabular-nums')}>
                    {row.values.amount
                      ? naira(row.values.amount)
                      : row.values.fileAmount
                        ? naira(row.values.fileAmount)
                        : '—'}
                  </td>
                  <td className={td}>
                    <StatusBadge tone={b.tone}>{b.label}</StatusBadge>
                  </td>
                </tr>
                {showFixes && fixes && (
                  <tr data-import-fixes={row.rowNumber}>
                    <td />
                    <td colSpan={7} className="px-3 pb-3 last:pr-4">
                      <RowFixes row={row} project={project} fixes={fixes} />
                    </td>
                  </tr>
                )}
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/** Phones: one card per row, the problem and its fixes first. */
export function PreviewCards({ rows, project, fixes }: Props) {
  return (
    <ul aria-label="Rows in the file" className="flex flex-col gap-2">
      {rows.map((row) => {
        const b = badge(row)
        return (
          <li
            key={row.rowNumber}
            data-import-row={row.rowNumber}
            data-needs-fix={row.status === 'needs_fix' || undefined}
            className="flex flex-col gap-2 rounded-xl border bg-card px-3.5 py-3"
          >
            <div className="flex items-start justify-between gap-2 text-sm">
              <span
                tabIndex={-1}
                data-row-heading
                className="rounded-sm text-muted-foreground tabular-nums outline-hidden focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-solid"
              >
                Row {row.rowNumber}
              </span>
              <StatusBadge tone={b.tone}>{b.label}</StatusBadge>
            </div>
            <PreviewCell row={row} field="description" fixes={fixes} className="font-medium" />
            {row.kind === 'item' && (
              <div className="grid grid-cols-3 gap-2 text-sm">
                <PreviewCell row={row} field="unit" fixes={fixes} />
                <PreviewCell row={row} field="quantity" fixes={fixes} />
                <PreviewCell row={row} field="rate" fixes={fixes} />
              </div>
            )}
            <p className="text-muted-foreground text-xs">
              {[row.phase && PHASE_LABELS[row.phase], row.values.amount && naira(row.values.amount)]
                .filter(Boolean)
                .join(' · ')}
            </p>
            {fixes && <RowFixes row={row} project={project} fixes={fixes} />}
          </li>
        )
      })}
    </ul>
  )
}
