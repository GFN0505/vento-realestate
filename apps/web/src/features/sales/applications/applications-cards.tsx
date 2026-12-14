import type { ApplicationRow } from '@vento/shared'
import { StatusBadge } from '@/components/status-badge'
import { cn } from '@/lib/utils'
import {
  APPLICATIONS_COPY,
  applicantText,
  canSendAgain,
  statusBadge,
  statusDetail,
} from './applications-words'
import { type RowActionProps, RowActions } from './row-actions'

/** Phones: one card per application (applicant and status, then project, interest and when). */
export function ApplicationsCards({
  rows,
  actions,
}: { rows: readonly ApplicationRow[] } & RowActionProps) {
  return (
    <ul aria-label="Applications" className="flex flex-col gap-2">
      {rows.map((row) => {
        const badge = statusBadge(row.status)
        const name = applicantText(row)
        const facts = [row.number, row.project.name, row.interest].filter(Boolean).join(' · ')
        return (
          <li
            key={row.id}
            className={cn(
              'flex min-h-14 items-center gap-2 rounded-xl border bg-card py-3 pl-3.5',
              // The ⋯ button brings its own room; without it the card keeps even sides.
              actions && canSendAgain(row) ? 'pr-1.5' : 'pr-3.5',
            )}
          >
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex items-start justify-between gap-2">
                <span
                  className={cn(
                    'min-w-0 text-sm',
                    name ? 'font-semibold' : 'text-muted-foreground italic',
                  )}
                >
                  {name ?? APPLICATIONS_COPY.noName}
                </span>
                <StatusBadge tone={badge.tone} className="shrink-0">
                  {badge.label}
                </StatusBadge>
              </div>
              <span className="text-muted-foreground text-xs tabular-nums">{facts}</span>
              <span className="text-muted-foreground text-xs tabular-nums">
                {statusDetail(row)}
              </span>
            </div>
            <RowActions row={row} actions={actions} />
          </li>
        )
      })}
    </ul>
  )
}
