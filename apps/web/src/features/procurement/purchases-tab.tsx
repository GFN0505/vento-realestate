import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { EmptyState } from '@vento/ui/components/empty-state'
import { todayInLagos } from '@vento/ui/lib/format'
import { Button } from '@vento/ui/ui/button'
import { ClipboardListIcon, PackagePlusIcon, PlusIcon } from 'lucide-react'
import { useState } from 'react'
import { DeliveriesCard } from './deliveries-card'
import { PosCard } from './pos-card'
import { posListQuery, REQUESTS_PAGE_SIZE, requestsListQuery } from './procurement-queries'
import { PROCUREMENT_COPY } from './procurement-words'
import { PurchasesSkeleton, type PurchasesTabProps } from './purchases-tab-lazy'
import { RequestSheets } from './request-sheets'
import { RequestsCard } from './requests-card'

/**
 * Purchases (board ProjectDetail, Contractors & POs card; plan §9): the project's requests,
 * open first, then its purchase orders with their chips. **Request materials** is the tab's
 * primary (sticky on phones, from the page); **New purchase order** beside it for those who
 * draft. *Deliveries* follow once anything has been received. Requests and sheets live in the
 * address.
 */
export function PurchasesTab({ project, search, address, canRequest }: PurchasesTabProps) {
  const today = todayInLagos()
  const page = search.listPage ?? 1
  const [requestCount, setRequestCount] = useState(REQUESTS_PAGE_SIZE)
  const requests = useQuery(requestsListQuery(project.id, requestCount))
  const pos = useQuery(posListQuery({ projectId: project.id, status: search.pos, page }))
  const failed = (requests.isError && !requests.data) || (pos.isError && !pos.data)
  const empty = requests.data?.total === 0 && pos.data?.total === 0 && !search.pos

  const actions = canRequest && (
    <div className="flex flex-wrap gap-2 max-md:hidden">
      <Button onClick={() => address.openRequest('new')}>
        <PackagePlusIcon aria-hidden />
        {PROCUREMENT_COPY.requestMaterials}
      </Button>
      <Button variant="outline" asChild>
        <Link to="/purchase-orders/$poId" params={{ poId: 'new' }} search={{ project: project.id }}>
          <PlusIcon aria-hidden />
          {PROCUREMENT_COPY.newPo}
        </Link>
      </Button>
    </div>
  )

  let body: React.ReactNode
  if (failed) {
    body = (
      <div
        role="alert"
        className="flex flex-col items-start gap-3 rounded-[10px] border bg-card p-5 text-sm text-muted-foreground"
      >
        {PROCUREMENT_COPY.purchasesError}
        <Button
          variant="outline"
          onClick={() => {
            void requests.refetch()
            void pos.refetch()
          }}
          disabled={requests.isFetching || pos.isFetching}
          className="max-md:h-11"
        >
          Try again
        </Button>
      </div>
    )
  } else if (!requests.data || !pos.data) {
    body = <PurchasesSkeleton />
  } else if (empty) {
    body = (
      <EmptyState
        icon={ClipboardListIcon}
        action={
          canRequest && (
            // Phones have the sticky Request materials under the tab already.
            <Button onClick={() => address.openRequest('new')} className="max-md:hidden">
              <PackagePlusIcon aria-hidden />
              {PROCUREMENT_COPY.requestMaterials}
            </Button>
          )
        }
      >
        {PROCUREMENT_COPY.purchasesEmpty}
      </EmptyState>
    )
  } else {
    body = (
      <>
        <RequestsCard
          rows={requests.data.items}
          total={requests.data.total}
          today={today}
          onOpen={address.openRequest}
          onMore={requestCount < 100 ? () => setRequestCount((n) => n + REQUESTS_PAGE_SIZE) : null}
          loadingMore={requests.isPlaceholderData && requests.isFetching}
        />
        <PosCard
          data={pos.data}
          chip={search.pos}
          page={page}
          today={today}
          onChip={address.poFilter}
          onPage={(p) => address.listPage(p)}
        />
        <DeliveriesCard projectId={project.id} />
      </>
    )
  }

  return (
    <section aria-label="Purchases" className="flex flex-col gap-4">
      {/* Empty, the empty state's own button is the one primary. */}
      {actions && !empty && <div className="flex justify-end">{actions}</div>}
      {body}
      <RequestSheets
        project={project}
        request={search.request}
        canRequest={canRequest}
        onOpen={address.showRequest}
        onClose={address.closeRequest}
      />
    </section>
  )
}
