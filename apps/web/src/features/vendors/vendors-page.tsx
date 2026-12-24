import { useQuery } from '@tanstack/react-query'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { PageHeader } from '@vento/ui/components/page-header'
import { SearchField } from '@vento/ui/components/search-field'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { useEffect } from 'react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { CHIP_ROW } from '@/features/projects/costs/chip-row'
import { usePageTitle } from '@/features/shell/use-page-title'
import { TeamPagination } from '@/features/team/team-pagination'
import { useOverlayHistory } from '@/lib/overlay-history'
import { can } from '@/lib/permissions'
import { ScoreNote } from './vendor-cells'
import { LazyVendorSheet } from './vendor-sheets-lazy'
import { VendorsLoadError } from './vendor-states'
import { chipOf, pageLine, searchForChip, VENDORS_CHIPS, VENDORS_COPY } from './vendor-words'
import { VendorsCards } from './vendors-cards'
import {
  VENDORS_PAGE_SIZE,
  vendorsCountQuery,
  vendorsListInput,
  vendorsListQuery,
} from './vendors-queries'
import { vendorsRoute } from './vendors-route'
import type { VendorsSearch } from './vendors-search'
import { AddVendorButton, VendorsEmpty, VendorsSkeleton } from './vendors-states'
import { VendorsTable } from './vendors-table'

/**
 * Vendors and contractors (boards Contractors, ContractorsMobile; list archetype): one list for
 * both roles, with registration expiry and the scorecard. A row opens the profile; **Add vendor**
 * (`?sheet=new`) opens the vendor sheet over the list.
 */
export function VendorsPage() {
  usePageTitle(VENDORS_COPY.title, { module: 'projects' })
  const access = useEffectiveAccess()
  const canCreate = can(access.permissions, 'projects', 'create')
  const phone = useMediaQuery(PHONE_QUERY)
  const { sheet, ...search } = vendorsRoute.useSearch()
  const navigate = vendorsRoute.useNavigate()
  const overlay = useOverlayHistory()
  const list = useQuery(vendorsListQuery(vendorsListInput(search)))
  const data = list.data
  const line = usePageLine()

  const go = (patch: Partial<VendorsSearch>, replace = false) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace })
  const update = (patch: Partial<VendorsSearch>) => void go(patch, true)
  const add = () => overlay.opened(go({ sheet: 'new' }))
  const filtered = Boolean(search.q || search.role || search.registration)
  // A page past the end (a vendor archived, an old link): back to page 1, never "No vendors yet".
  const pastEnd = data !== undefined && data.items.length === 0 && data.total > 0
  useEffect(() => {
    if (pastEnd && search.page)
      void navigate({ search: (prev) => ({ ...prev, page: undefined }), replace: true })
  }, [pastEnd, search.page, navigate])

  return (
    <div className="flex flex-col gap-5 pb-24 md:pb-0">
      <PageHeader
        title={VENDORS_COPY.title}
        description={line ?? <span className="invisible">Loading</span>}
        actions={canCreate && <AddVendorButton onClick={add} />}
        className={canCreate ? '[&>div:last-child]:max-md:hidden' : undefined}
      />
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:gap-3">
        <SearchField
          id="vendors-search"
          value={search.q}
          onSearch={(q) => update({ q, page: undefined })}
          label={VENDORS_COPY.search}
          placeholder={VENDORS_COPY.search}
          className="shrink-0 md:w-72"
        />
        <FilterChips
          label="Show"
          chips={VENDORS_CHIPS}
          value={chipOf(search)}
          onChange={(chip) => update(searchForChip(chip))}
          className={CHIP_ROW}
        />
      </div>
      <div
        aria-busy={list.isFetching || undefined}
        className={cn(
          'flex flex-col gap-4 transition-opacity duration-150',
          list.isPlaceholderData && list.isFetching && 'opacity-60',
        )}
      >
        {list.isError && !data ? (
          <VendorsLoadError onRetry={() => void list.refetch()} retrying={list.isFetching} />
        ) : !data || pastEnd ? (
          <VendorsSkeleton phone={phone} />
        ) : data.items.length === 0 ? (
          <VendorsEmpty
            filtered={filtered}
            archived={search.archived === true}
            onClear={() =>
              update({
                q: undefined,
                role: undefined,
                registration: undefined,
                archived: undefined,
                page: undefined,
              })
            }
            onAdd={canCreate ? add : null}
          />
        ) : (
          <>
            {phone ? <VendorsCards rows={data.items} /> : <VendorsTable rows={data.items} />}
            <ScoreNote rows={data.items} />
          </>
        )}
        {data && (
          <TeamPagination
            page={search.page ?? 1}
            pageSize={VENDORS_PAGE_SIZE}
            total={data.total}
            onPage={(page) => void go({ page: page > 1 ? page : undefined })}
          />
        )}
      </div>
      {canCreate && phone && (
        <div className="fixed inset-x-0 bottom-(--tabbar-height) z-30 border-t bg-background/95 px-4 py-2 md:hidden">
          <AddVendorButton onClick={add} className="w-full shadow-lg" />
        </div>
      )}
      <LazyVendorSheet
        open={canCreate && sheet === 'new'}
        vendor={null}
        onClose={() => overlay.close(() => void go({ sheet: undefined }, true))}
      />
    </div>
  )
}

/** "6 vendors · 1 with a registration expiring in 30 days · 1 with one expired", once all three counts are in. */
function usePageLine(): string | null {
  const all = useQuery(vendorsCountQuery())
  const expiring = useQuery(vendorsCountQuery('expiring'))
  const expired = useQuery(vendorsCountQuery('expired'))
  if (all.data === undefined || expiring.data === undefined || expired.data === undefined) {
    return null
  }
  return pageLine(all.data, expiring.data, expired.data)
}
