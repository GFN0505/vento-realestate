import { Link } from '@tanstack/react-router'
import { dueDateText, moneyText } from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import { ChevronRightIcon } from 'lucide-react'
import { linesText } from '../books/opening-words'
import { CameBackBadge, CameBackLine } from './draft-came-back'
import { type DraftsProps, draftSearch, openOnClick } from './drafts-table'
import { loadJournalSheet } from './journal-sheet-door'

/**
 * Phones: one card per draft (the date, what it's for, the total, who drafted it and, waiting,
 * when it was sent), the whole card a 44 px+ target opening the sheet.
 */
export function DraftsCards({ rows, sent, onOpen }: DraftsProps) {
  return (
    <ul
      aria-label={sent ? 'Journals waiting for approval' : 'Journal drafts'}
      className="flex flex-col gap-2"
    >
      {rows.map((r) => (
        <li key={r.id}>
          <Link
            to="."
            search={draftSearch(r.id)}
            preload="intent"
            onClick={openOnClick(r.id, onOpen)}
            onPointerDown={() => void loadJournalSheet().catch(() => {})}
            className="flex min-h-14 w-full items-center gap-3 rounded-xl border bg-card px-3.5 py-3 text-left outline-hidden transition-colors active:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="flex items-baseline justify-between gap-2 text-sm tabular-nums">
                <span className="text-muted-foreground">{dueDateText(r.entryOn)}</span>
                <span className="font-medium">{moneyText(r.totalNgn, 'NGN')}</span>
              </span>
              <span className="line-clamp-2 font-medium text-[13px] [overflow-wrap:anywhere]">
                {r.description}
              </span>
              {r.cameBack && (
                <span className="flex flex-col items-start gap-0.5">
                  <CameBackBadge cameBack={r.cameBack} />
                  <CameBackLine cameBack={r.cameBack} />
                </span>
              )}
              <span className="truncate text-muted-foreground text-xs">
                {[
                  r.createdBy,
                  linesText(r.lineCount),
                  sent && r.sentAt ? `sent ${formatDate(r.sentAt)}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
            <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          </Link>
        </li>
      ))}
    </ul>
  )
}
