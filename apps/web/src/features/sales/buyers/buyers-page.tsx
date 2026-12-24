import { useQuery } from '@tanstack/react-query'
import { PageHeader } from '@vento/ui/components/page-header'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { useEffect } from 'react'
import { ContactsSkeleton, LoadError } from '@/features/contacts/contacts-states'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { usePageTitle } from '@/features/shell/use-page-title'
import { TeamPagination } from '@/features/team/team-pagination'
import { useOverlayHistory } from '@/lib/overlay-history'
import { can } from '@/lib/permissions'
import { SendFormButton } from '../applications/applications-states'
import { useOpenSend } from '../applications/use-open-send'
import { LazyBuyerSheet } from './buyer-sheet-lazy'
import { BuyersCards } from './buyers-cards'
import { BUYERS_PAGE_SIZE, buyersListInput, buyersListQuery } from './buyers-queries'
import { buyersRoute } from './buyers-route'
import { type BuyersSearch, validateBuyersSearch } from './buyers-search'
import { AddBuyerButton, BuyersEmpty } from './buyers-states'
import { BuyersTable } from './buyers-table'
import { BuyersTabs } from './buyers-tabs'
import { BuyersToolbar } from './buyers-toolbar'
import { BUYERS_COPY, buyersLine } from './buyers-words'

/**
 * Sales → Buyers (pattern: list): every buyer, where they live and, for people who handle KYC,
 * where their KYC stands; the **Pending verification** chip is the verifier's queue until Home's
 * arrives with slice 3. **Add buyer** (`?sheet=add`) opens the buyer sheet over the list.
 */
export function BuyersPage() {
  usePageTitle(BUYERS_COPY.title, { module: 'sales' })
  const access = useEffectiveAccess()
  const canCreate = can(access.permissions, 'sales', 'create')
  // Slice 4: Buyers → **Send application form**, the first of its three taps.
  const canSendForms = canCreate && access.features.has('sales.applications')
  const openSend = useOpenSend()
  const showKyc = can(access.permissions, 'compliance', 'view')
  const phone = useMediaQuery(PHONE_QUERY)
  const { sheet, ...search } = buyersRoute.useSearch({ select: validateBuyersSearch })
  const navigate = buyersRoute.useNavigate()
  const overlay = useOverlayHistory()
  const input = buyersListInput(showKyc ? search : { ...search, kyc: undefined })
  const list = useQuery(buyersListQuery(input))
  const data = list.data

  const go = (patch: Partial<BuyersSearch>, replace = false) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace })
  const update = (patch: Partial<BuyersSearch>) => void go(patch, true)
  const add = () => overlay.opened(go({ sheet: 'add' }))
  const filtered = Boolean(search.q || search.segment || (showKyc && search.kyc))
  const pastEnd = data !== undefined && data.items.length === 0 && data.total > 0
  useEffect(() => {
    if (pastEnd && search.page)
      void navigate({ search: (prev) => ({ ...prev, page: undefined }), replace: true })
  }, [pastEnd, search.page, navigate])
  const line = data
    ? buyersLine(data.counts, data.total, filtered || search.archived === true)
    : null

  return (
    <div className="flex flex-col gap-5 pb-24 md:pb-0">
      <PageHeader
        title={BUYERS_COPY.title}
        description={line ?? <span className="invisible">Loading</span>}
        actions={
          canCreate && (
            <>
              {canSendForms && <SendFormButton variant="outline" onClick={() => openSend()} />}
              <AddBuyerButton onClick={add} />
            </>
          )
        }
        className={canCreate ? '[&>div:last-child]:max-md:hidden' : undefined}
      />
      <BuyersTabs current="buyers" />
      <BuyersToolbar search={search} showKyc={showKyc} update={update} />
      <div
        aria-busy={list.isFetching || undefined}
        className={cn(
          'flex flex-col gap-4 transition-opacity duration-150',
          list.isPlaceholderData && list.isFetching && 'opacity-60',
        )}
      >
        {list.isError && !data ? (
          <LoadError
            message={BUYERS_COPY.loadError}
            onRetry={() => void list.refetch()}
            retrying={list.isFetching}
          />
        ) : !data || pastEnd ? (
          <ContactsSkeleton phone={phone} />
        ) : data.items.length === 0 ? (
          <BuyersEmpty
            filtered={filtered}
            archived={search.archived === true}
            onClear={() =>
              update({
                q: undefined,
                kyc: undefined,
                segment: undefined,
                archived: undefined,
                page: undefined,
              })
            }
            onAdd={canCreate ? add : null}
          />
        ) : phone ? (
          <BuyersCards rows={data.items} />
        ) : (
          <BuyersTable
            rows={data.items}
            showKyc={showKyc}
            sort={{ sort: input.sort, dir: input.dir }}
            onSort={(sort) =>
              update({
                sort: sort === 'name' ? undefined : sort,
                // A second press on the same column turns it round.
                dir: sort === input.sort ? (input.dir === 'asc' ? 'desc' : 'asc') : undefined,
                page: undefined,
              })
            }
          />
        )}
        {data && (
          <TeamPagination
            page={search.page ?? 1}
            pageSize={BUYERS_PAGE_SIZE}
            total={data.total}
            onPage={(page) => void go({ page: page > 1 ? page : undefined })}
          />
        )}
      </div>
      {canCreate && phone && (
        <div className="fixed inset-x-0 bottom-(--tabbar-height) z-30 border-t bg-background/95 px-4 py-2 md:hidden">
          <div className="flex gap-2">
            {canSendForms && (
              <SendFormButton
                variant="outline"
                onClick={() => openSend()}
                className="min-w-0 flex-1 bg-card shadow-lg"
              />
            )}
            <AddBuyerButton onClick={add} className="min-w-0 flex-1 shadow-lg" />
          </div>
        </div>
      )}
      <LazyBuyerSheet
        open={canCreate && sheet === 'add'}
        mode="add"
        contact={null}
        onClose={() => overlay.close(() => void go({ sheet: undefined }, true))}
      />
    </div>
  )
}
