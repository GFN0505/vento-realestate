import { Link } from '@tanstack/react-router'
import type { CloseOverview, OverviewRow as Row } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { Button } from '@vento/ui/ui/button'
import { Building2Icon, ChevronRightIcon } from 'lucide-react'
import { locksSpanText } from './close-words'
import { coversMonth, OVERVIEW_COPY, rowBadge, rowLockText, rowWhyText } from './overview-words'
import type { RowList } from './use-overview-lists'

type Props = { row: Row; overview: CloseOverview; state: RowList | undefined }

/**
 * One company on All companies (plan §7; the Pick a company card): name, where its lock stands,
 * the months it would lock, or why it can't; the badge says how many items are open (its
 * checklist loading in place). The whole card opens the company on the month the card is about;
 * Try again sits above the link.
 */
export function OverviewCompany({ row, overview, state }: Props) {
  const list = state?.list
  const failed = state?.failed ?? false
  const badge = rowBadge(row, overview, list?.open, failed)
  const lockLine = rowLockText(row)
  // A company locked through the month says so once, in its lock line.
  const why = coversMonth(row, overview.through) ? null : rowWhyText(row, overview)
  const next = row.next
  return (
    <li className="relative flex min-h-16 items-center gap-3 rounded-[12px] border bg-card px-4 py-3 transition-colors has-[a:hover]:bg-muted/50 has-[a:active]:bg-muted">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <Building2Icon aria-hidden className="size-4" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Link
          to="."
          search={next ? { entity: row.entityId, through: next.through } : { entity: row.entityId }}
          preload="intent"
          className="rounded-sm font-semibold text-sm outline-hidden [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-[12px] focus-visible:after:outline-solid focus-visible:after:outline-2 focus-visible:after:outline-ring"
        >
          {row.companyName}
        </Link>
        {lockLine && <span className="text-muted-foreground text-xs tabular-nums">{lockLine}</span>}
        {next ? (
          <span className="flex flex-wrap items-center gap-x-1.5 text-xs tabular-nums">
            <span className="font-medium">
              {next.from.slice(0, 7) === next.through.slice(0, 7)
                ? next.label
                : locksSpanText(next)}
            </span>
            {failed && state && (
              <span className="flex flex-wrap items-center gap-x-1.5 max-sm:basis-full">
                {/* Phones: on its own line, so no "·" leads it. */}
                <span className="text-muted-foreground max-sm:hidden">
                  · {OVERVIEW_COPY.listError}
                </span>
                <span className="text-muted-foreground sm:hidden">{OVERVIEW_COPY.listError}</span>
                <Button
                  variant="link"
                  onClick={state.retry}
                  disabled={state.retrying}
                  aria-label={`Try again: ${row.companyName}'s checklist`}
                  className="relative z-10 h-auto min-h-11 p-0 text-xs md:min-h-6"
                >
                  Try again
                </Button>
              </span>
            )}
          </span>
        ) : (
          why && <span className="text-muted-foreground text-xs">{why}</span>
        )}
        {/* Phones: the state under the name, so a long name keeps its room. */}
        <StatusBadge tone={badge.tone} className="mt-1 w-fit sm:hidden">
          {badge.label}
        </StatusBadge>
      </span>
      <StatusBadge tone={badge.tone} className="shrink-0 max-sm:hidden">
        {badge.label}
      </StatusBadge>
      <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    </li>
  )
}
