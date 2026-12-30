import { Link } from '@tanstack/react-router'
import { type FinanceOverview, lagosMonthOf } from '@vento/shared'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import {
  BanknoteIcon,
  CalendarClockIcon,
  HandCoinsIcon,
  LandmarkIcon,
  PercentIcon,
  ReceiptTextIcon,
} from 'lucide-react'
import { StatCard } from '@/components/stat-card'
import { OverviewTile, STRETCHED_LINK } from './overview-tile'
import {
  cashByCompany,
  cashWords,
  collectedByCompany,
  collectedWords,
  OVERVIEW_COPY,
  owedByCompany,
  owedWords,
  youOweByCompany,
  youOweWords,
} from './overview-words'
import { SpentTileCard } from './spent-tile'
import { SPENT_COPY } from './spent-words'
import { TaxesDueTileCard } from './taxes-due-tile'
import { TAXES_DUE_COPY } from './taxes-due-words'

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
  const { collected, owed, cash, youOwe, spent, taxesDue } = overview
  // Each By company list holds the longest one's rows, so the dividers line up across a row.
  const rows = Math.max(
    collected?.byEntity.length ?? 0,
    owed?.byEntity.length ?? 0,
    cash?.byEntity.length ?? 0,
    youOwe?.byEntity.length ?? 0,
    spent?.perCompany.length ?? 0,
    taxesDue?.perCompany.length ?? 0,
  )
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
      {cash && <CashTileCard tile={cash} companyRows={rows} />}
      {youOwe && <YouOweTileCard tile={youOwe} companyRows={rows} />}
      {spent && <SpentTileCard tile={spent} companyRows={rows} />}
      {taxesDue && <TaxesDueTileCard tile={taxesDue} companyRows={rows} />}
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

/** Cash (decision 0073): every bank account's ledger balance; it opens Bank accounts. */
function CashTileCard({
  tile,
  companyRows,
}: {
  tile: NonNullable<FinanceOverview['cash']>
  companyRows: number
}) {
  const words = cashWords(tile)
  return (
    <OverviewTile
      name={OVERVIEW_COPY.cash}
      icon={icon(LandmarkIcon)}
      label={
        <Link
          to="/finance/bank-accounts"
          search={(prev) => ({ entity: prev.entity })}
          preload="intent"
          className={STRETCHED_LINK}
        >
          {OVERVIEW_COPY.cash}
        </Link>
      }
      value={words.value}
      lines={words.lines}
      warnings={words.warnings}
      companies={cashByCompany(tile)}
      companyRows={companyRows}
    />
  )
}

/** You owe (Finance slice 8): approved bills due this week or overdue; it opens Bills to pay. */
function YouOweTileCard({
  tile,
  companyRows,
}: {
  tile: NonNullable<FinanceOverview['youOwe']>
  companyRows: number
}) {
  const words = youOweWords(tile)
  return (
    <OverviewTile
      name={OVERVIEW_COPY.youOwe}
      icon={icon(ReceiptTextIcon)}
      label={
        <Link
          to="/finance/bills/{-$billId}"
          params={{ billId: undefined }}
          search={(prev) => ({ entity: prev.entity })}
          preload="intent"
          className={STRETCHED_LINK}
        >
          {OVERVIEW_COPY.youOwe}
        </Link>
      }
      value={words.value}
      lines={words.lines}
      companies={youOweByCompany(tile)}
      companyRows={companyRows}
    />
  )
}

/**
 * While the figures load: the tiles in their final shape. Cash only where it may come (the
 * ledger on, the member not limited to projects), so nothing jumps when it does.
 */
export function OverviewTilesSkeleton({
  cash = false,
  youOwe = false,
  spent = false,
  taxes = false,
}: {
  cash?: boolean
  youOwe?: boolean
  spent?: boolean
  taxes?: boolean
}) {
  return (
    <div aria-hidden className={TILE_GRID}>
      {[
        [OVERVIEW_COPY.collected, HandCoinsIcon] as const,
        [OVERVIEW_COPY.owed, CalendarClockIcon] as const,
        ...(cash ? [[OVERVIEW_COPY.cash, LandmarkIcon] as const] : []),
        ...(youOwe ? [[OVERVIEW_COPY.youOwe, ReceiptTextIcon] as const] : []),
        ...(spent ? [[SPENT_COPY.name, BanknoteIcon] as const] : []),
        ...(taxes ? [[TAXES_DUE_COPY.name, PercentIcon] as const] : []),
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
