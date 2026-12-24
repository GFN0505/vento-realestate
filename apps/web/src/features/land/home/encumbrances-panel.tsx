import { Link } from '@tanstack/react-router'
import type { LandHome } from '@vento/shared'
import { formatDate, formatDayMonth } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { blocksSalesText, encumbranceLabel, nextDateLabel } from '@/features/land/encumbrance-words'
import { HomePanel, HomePanelNote } from '@/features/shell/home-panel'
import { LAND_HOME_COPY, monthYear, servedWord } from './land-home-words'

type Encumbrances = LandHome['encumbrances']
type Row = Encumbrances['active'][number]

const seeAll =
  'rounded-sm font-semibold text-link outline-hidden underline-offset-4 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center'

const rowLink =
  'flex min-h-11 items-center justify-between gap-3 rounded-md px-2 py-2 text-[13px] outline-hidden transition-colors duration-150 hover:bg-muted/60 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none'

/** "Hearing 14 Jan", "Next date 3 Mar 2027", "Hearing was 2 Nov"; "Lodged Sep 2026" without one. */
function dateText(row: Row, today: string): string {
  if (!row.nextOn) return `${servedWord(row.type)} ${monthYear(row.servedOn)}`
  const day =
    row.nextOn.slice(0, 4) === today.slice(0, 4)
      ? formatDayMonth(row.nextOn)
      : formatDate(row.nextOn)
  return `${nextDateLabel(row.type)}${row.nextOn < today ? ' was' : ''} ${day}`
}

/**
 * Encumbrances (board HomeLand): up to five active claims, blocking ones first then by next
 * date, each opening its parcel's Encumbrances tab. The claimant shows only to people who may
 * see it (spec question 13); everyone else sees the case or caveat number.
 */
export function EncumbrancesPanel({
  encumbrances,
  today,
}: {
  encumbrances: Encumbrances
  today: string
}) {
  // "See all", not "See all {n}": the count is claims, the list it opens counts parcels.
  const { active, activeCount } = encumbrances
  return (
    <HomePanel
      title="Encumbrances"
      aside={
        activeCount > 0 && (
          <Link to="/land" search={{ filter: 'encumbered' }} preload="intent" className={seeAll}>
            See all
          </Link>
        )
      }
    >
      {active.length === 0 ? (
        <HomePanelNote>{LAND_HOME_COPY.encumbrancesEmpty}</HomePanelNote>
      ) : (
        <ul className="-mx-2 -my-1 flex flex-col">
          {active.map((row) => {
            const who = row.claimant ?? row.reference
            return (
              <li key={row.id} className="border-t first:border-t-0">
                <Link
                  to="/land/$parcelId"
                  params={{ parcelId: row.parcelId }}
                  search={{ tab: 'encumbrances' }}
                  preload="intent"
                  className={rowLink}
                >
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate font-semibold">
                      {encumbranceLabel(row.type)} · {row.parcelName}
                    </span>
                    <span className="truncate text-muted-foreground text-xs">
                      <span className="sr-only">. </span>
                      {blocksSalesText(row.blocksSales)}
                      {who && ` · ${who}`}
                    </span>
                  </span>
                  <span
                    className={cn(
                      'shrink-0 whitespace-nowrap font-semibold tabular-nums',
                      row.blocksSales ? 'text-status-rose-fg' : 'text-muted-foreground',
                    )}
                  >
                    <span className="sr-only">, </span>
                    {dateText(row, today)}
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </HomePanel>
  )
}

export function EncumbrancesSkeleton() {
  return (
    <HomePanel title="Encumbrances">
      <div aria-hidden className="flex flex-col gap-4">
        {[0, 1].map((i) => (
          <div key={i} className="flex items-center justify-between gap-3">
            <span className="flex flex-col gap-1.5">
              <Skeleton className="h-3.5 w-36" />
              <Skeleton className="h-3 w-24" />
            </span>
            <Skeleton className="h-3.5 w-20" />
          </div>
        ))}
      </div>
    </HomePanel>
  )
}
