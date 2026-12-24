import { Link } from '@tanstack/react-router'
import { type FinanceOverview, lagosMonthOf } from '@vento/shared'
import { CalendarClockIcon, HandCoinsIcon } from 'lucide-react'
import { StatCard } from '@/components/stat-card'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { OverviewTile, STRETCHED_LINK } from './overview-tile'
import {
  collectedByCompany,
  collectedWords,
  OVERVIEW_COPY,
  owedByCompany,
  owedWords,
} from './overview-words'

const icon = (Icon: typeof HandCoinsIcon) => <Icon className="size-4" strokeWidth={1.9} />

/** Two columns from about 600 px, one on a phone; missing tiles leave no hole. */
export const TILE_GRID = 'grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-4'

type Props = {
  overview: FinanceOverview
  /** Finance create: Record receipt when nothing is in yet. */
  canRecord: boolean
}

/**
 * The tiles the organization has (decision 0055: one whose source isn't built is absent, never
 * empty), in the plan's order. Each opens the page behind it.
 */
export function OverviewTiles({ overview, canRecord }: Props) {
  const { collected, owed } = overview
  // Each By company list holds the longest one's rows, so the dividers line up across a row.
  const rows = Math.max(collected?.byEntity.length ?? 0, owed?.byEntity.length ?? 0)
  return (
    <div className={TILE_GRID}>
      {collected && (
        <CollectedTile
          tile={collected}
          asOf={overview.asOf}
          canRecord={canRecord}
          companyRows={rows}
        />
      )}
      {owed && <OwedTile tile={owed} companyRows={rows} />}
    </div>
  )
}

function CollectedTile({
  tile,
  asOf,
  canRecord,
  companyRows,
}: {
  tile: NonNullable<FinanceOverview['collected']>
  asOf: string
  canRecord: boolean
  companyRows: number
}) {
  const words = collectedWords(tile)
  // The page it opens counts the same days: from the first of the month to today.
  const month = lagosMonthOf(asOf, 0)
  return (
    <OverviewTile
      name={OVERVIEW_COPY.collected}
      icon={icon(HandCoinsIcon)}
      label={
        <Link
          to="/finance/receipts/{-$receiptId}"
          params={{ receiptId: undefined }}
          search={(prev) => ({ entity: prev.entity, from: month.from, to: month.to })}
          preload="intent"
          className={STRETCHED_LINK}
        >
          {OVERVIEW_COPY.collected}
        </Link>
      }
      value={words.value}
      lines={words.lines}
      companies={collectedByCompany(tile)}
      companyRows={companyRows}
      action={
        words.empty &&
        canRecord && (
          <Button asChild variant="outline" size="sm" className="max-md:h-11">
            <Link
              to="/finance/receipts/{-$receiptId}"
              params={{ receiptId: undefined }}
              search={(prev) => ({ entity: prev.entity, sheet: 'record-receipt' })}
              preload="intent"
            >
              {OVERVIEW_COPY.record}
            </Link>
          </Button>
        )
      }
    />
  )
}

function OwedTile({
  tile,
  companyRows,
}: {
  tile: NonNullable<FinanceOverview['owed']>
  companyRows: number
}) {
  const words = owedWords(tile)
  return (
    <OverviewTile
      name={OVERVIEW_COPY.owed}
      icon={icon(CalendarClockIcon)}
      label={
        <Link
          to="/finance/buyers-who-owe"
          // The tile counts the company only, so the page opens without a project.
          search={(prev) => ({ entity: prev.entity, project: undefined })}
          preload="intent"
          className={STRETCHED_LINK}
        >
          {OVERVIEW_COPY.owed}
        </Link>
      }
      value={words.value}
      lines={words.lines}
      companies={owedByCompany(tile)}
      companyRows={companyRows}
    />
  )
}

/** While the figures load: the two tiles in their final shape. */
export function OverviewTilesSkeleton() {
  return (
    <div aria-hidden className={TILE_GRID}>
      {[
        [OVERVIEW_COPY.collected, HandCoinsIcon] as const,
        [OVERVIEW_COPY.owed, CalendarClockIcon] as const,
      ].map(([label, Icon]) => (
        <StatCard
          key={label}
          label={label}
          icon={icon(Icon)}
          value={<Skeleton className="inline-block h-[0.8em] w-20" />}
          detail={<Skeleton className="h-3 w-40" />}
        />
      ))}
    </div>
  )
}
