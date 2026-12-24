import type { IssueRow as Row } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { ChevronRightIcon } from 'lucide-react'
import { areaName } from '../feed/feed-words'
import { issueBadgeText, issueTone, openForText, resolvedText } from './issue-words'

type Props = { row: Row; onOpen: (id: string) => void; onIntent: () => void }

/**
 * One issue: its type in words and colour, what's wrong, where, how long it's been open and who
 * raised it. The whole row opens the issue's sheet.
 */
export function IssueRow({ row, onOpen, onIntent }: Props) {
  const age = row.status === 'open' ? openForText(row.openDays) : resolvedText(row)
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(row.id)}
        onPointerEnter={onIntent}
        onFocus={onIntent}
        className="flex min-h-[60px] w-full items-center gap-3 px-4 py-3 text-left outline-hidden transition-colors hover:bg-muted/50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-5"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
          <StatusBadge
            tone={issueTone(row.type, row.status)}
            className="w-fit sm:w-[5.5rem] sm:justify-center"
          >
            {issueBadgeText(row.type)}
          </StatusBadge>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="line-clamp-2 font-medium text-[13px] leading-snug">
              {row.description}
            </span>
            <span className="truncate text-muted-foreground text-xs">
              {areaName(row.area)} · Raised by {row.raisedBy.name}
            </span>
          </span>
          <span
            className={
              row.status === 'open' && row.openDays >= 3 && row.type === 'safety'
                ? 'shrink-0 font-semibold text-status-rose-fg text-xs tabular-nums'
                : 'shrink-0 text-muted-foreground text-xs tabular-nums'
            }
          >
            {age}
          </span>
        </span>
        <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </button>
    </li>
  )
}
