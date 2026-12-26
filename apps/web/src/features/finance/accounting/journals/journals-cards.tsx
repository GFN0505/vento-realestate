import { Link } from '@tanstack/react-router'
import { dueDateText, type JournalRow, moneyText } from '@vento/shared'
import { ChevronRightIcon } from 'lucide-react'
import { ENTRY, keepEntity, ReversalBadge } from './journals-table'
import { foreignText, sourceRepeats } from './journals-words'

/**
 * Phones: one card per entry (number and date, the description, the amount and the source), the
 * whole card a 44 px+ target. The source's own link lives on the entry, one tap further: two
 * targets in one card are too easy to miss on a site phone.
 */
export function JournalsCards({ rows }: { rows: readonly JournalRow[] }) {
  return (
    <ul aria-label="Journal entries" className="flex flex-col gap-2">
      {rows.map((r) => {
        const foreign = foreignText(r.foreign)
        return (
          <li key={r.id}>
            <Link
              to={ENTRY}
              params={{ entryId: r.id }}
              search={keepEntity}
              preload="intent"
              className="flex min-h-14 w-full items-center gap-3 rounded-xl border bg-card px-3.5 py-3 text-left outline-hidden transition-colors active:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0 font-semibold text-sm tabular-nums">
                    {r.number}
                    <span className="font-normal text-muted-foreground">
                      {' · '}
                      {dueDateText(r.entryDate)}
                    </span>
                  </span>
                  <ReversalBadge row={r} />
                </span>
                <span className="line-clamp-2 text-[13px] [overflow-wrap:anywhere]">
                  {r.description}
                </span>
                <span className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs tabular-nums">
                  <span className="font-medium">
                    {moneyText(r.totalNgn, 'NGN')}
                    {foreign.length > 0 && (
                      <span className="font-normal text-muted-foreground">
                        {' · '}
                        {foreign.join(' · ')}
                      </span>
                    )}
                  </span>
                  {!sourceRepeats(r) && (
                    <span className="min-w-0 truncate text-muted-foreground">{r.source.label}</span>
                  )}
                </span>
              </span>
              <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
