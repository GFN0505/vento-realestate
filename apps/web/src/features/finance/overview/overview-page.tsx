import { useQuery } from '@tanstack/react-query'
import { Link, useSearch } from '@tanstack/react-router'
import { PageHeader } from '@vento/ui/components/page-header'
import { uuidParam } from '@vento/ui/lib/search-params'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { PlusIcon } from 'lucide-react'
import { LoadError } from '@/features/contacts/contacts-states'
import { useCurrentEntity } from '@/features/entity/use-current-entity'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { usePageTitle } from '@/features/shell/use-page-title'
import { can } from '@/lib/permissions'
import { overviewQuery } from './overview-queries'
import { OverviewTiles, OverviewTilesSkeleton } from './overview-tiles'
import { OVERVIEW_COPY } from './overview-words'

/**
 * Finance → Overview (decision 0055, Finance slice 1, boards Finance and FinanceMobile: the header
 * and KPI strip): where the money stands for the top bar's company or all companies. Collected
 * this month, Owed to you, Cash (Finance slice 4), You owe (slice 8) and Spent this month (slice 9),
 * each opening the page behind it. **Record receipt** for Finance
 * create. Follows the shell's company only (no project filter, as Receipts).
 */
export function OverviewPage() {
  usePageTitle(OVERVIEW_COPY.title, { module: 'finance' })
  const access = useEffectiveAccess()
  const canRecord = can(access.permissions, 'finance', 'create')
  const companyWide = access.projectLimited !== true
  const cashMayShow = access.features.has('finance.ledger') && companyWide
  const youOweMayShow = access.features.has('finance.vendor_bills') && companyWide
  // Spent needs the ledger too, and shows once a company's books have started (as Cash).
  const spentMayShow = youOweMayShow && cashMayShow
  // Taxes due next (slice 10) needs the ledger too, once a company's books have started.
  const taxesMayShow = access.features.has('finance.tax') && cashMayShow
  const current = useCurrentEntity()
  // The address's company, as the loader read it, so the page uses the loader's request.
  const entity = useSearch({ from: '/_app/_shell', select: (s) => s.entity })
  const overview = useQuery(overviewQuery(entity))
  const data = overview.data
  // One company names itself under the title; All companies says nothing (the switcher says
  // it). The skeleton only holds a name's place while one is coming.
  const company =
    current.entity?.name ??
    (current.status === 'pending' && uuidParam(entity) ? (
      <Skeleton className="inline-block h-3.5 w-28 align-middle" />
    ) : undefined)

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={OVERVIEW_COPY.title}
        description={company}
        actions={
          canRecord && (
            <Button asChild className="max-md:h-11">
              <Link
                to="/finance/receipts/{-$receiptId}"
                params={{ receiptId: undefined }}
                search={(prev) => ({ entity: prev.entity, sheet: 'record-receipt' })}
                preload="intent"
              >
                <PlusIcon aria-hidden />
                {OVERVIEW_COPY.record}
              </Link>
            </Button>
          )
        }
      />
      <section aria-label="Overview" aria-busy={overview.isFetching || undefined}>
        {data ? (
          <OverviewTiles overview={data} canRecord={canRecord} />
        ) : overview.isError ? (
          <LoadError
            message={`${OVERVIEW_COPY.loadError} Check your connection and try again.`}
            onRetry={() => void overview.refetch()}
            retrying={overview.isFetching}
          />
        ) : (
          <OverviewTilesSkeleton
            cash={cashMayShow}
            youOwe={youOweMayShow}
            spent={spentMayShow}
            taxes={taxesMayShow}
          />
        )}
      </section>
    </div>
  )
}
