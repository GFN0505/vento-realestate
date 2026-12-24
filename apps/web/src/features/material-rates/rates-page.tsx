import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { PageHeader } from '@vento/ui/components/page-header'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { CostsError } from '@/features/projects/costs/boq-states'
import { usePageTitle } from '@/features/shell/use-page-title'
import { TeamPagination } from '@/features/team/team-pagination'
import { useOverlayHistory } from '@/lib/overlay-history'
import { can } from '@/lib/permissions'
import { RatesCards } from './rates-cards'
import { materialsListQuery, RATES_PAGE_SIZE, ratesListInput } from './rates-queries'
import type { RatesSearch } from './rates-search'
import { LazyMaterialSheet, LazyQuoteSheet, preloadMaterialSheet } from './rates-sheets-lazy'
import { AddQuoteButton, RatesEmpty, RatesSkeleton } from './rates-states'
import { RatesTable } from './rates-table'
import { RatesToolbar } from './rates-toolbar'
import { RATES_COPY } from './rates-words'

const route = getRouteApi('/_app/_shell/material-rates')

/**
 * Material rates (boards MaterialRates, MaterialRatesMobile; list archetype): the organization's
 * dated prices against each BoQ rate. A material opens in a sheet (`?material=`) with its price
 * history and effect on projects; **Add quote** (`?sheet=quote`) records a new price.
 */
export function RatesPage() {
  usePageTitle(RATES_COPY.title, { module: 'projects' })
  const access = useEffectiveAccess()
  const canCreate = can(access.permissions, 'projects', 'create')
  const phone = useMediaQuery(PHONE_QUERY)
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const overlay = useOverlayHistory()
  const list = useQuery(materialsListQuery(ratesListInput(search)))
  const data = list.data

  const go = (patch: Partial<RatesSearch>, replace = false) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace })
  const update = (patch: Partial<RatesSearch>) => void go(patch, true)
  const open = (material: string) => overlay.opened(go({ material, sheet: undefined }))
  const addQuote = (material?: string) => overlay.opened(go({ sheet: 'quote', material }))

  return (
    <div className="flex flex-col gap-5 pb-24 md:pb-0">
      <PageHeader
        title={RATES_COPY.title}
        description={RATES_COPY.subtitle}
        actions={canCreate && <AddQuoteButton onClick={() => addQuote()} />}
        className={canCreate ? '[&>div:last-child]:max-md:hidden' : undefined}
      />
      <RatesToolbar search={search} update={update} />
      <div
        aria-busy={list.isFetching || undefined}
        className={cn(
          'flex flex-col gap-4 transition-opacity duration-150',
          list.isPlaceholderData && list.isFetching && 'opacity-60',
        )}
      >
        {list.isError && !data ? (
          <CostsError
            message={RATES_COPY.loadError}
            onRetry={() => void list.refetch()}
            retrying={list.isFetching}
          />
        ) : !data ? (
          <RatesSkeleton phone={phone} />
        ) : data.items.length === 0 ? (
          <RatesEmpty
            filtered={Boolean(search.q || search.group)}
            archived={search.archived === true}
            onClear={() =>
              update({ q: undefined, group: undefined, archived: undefined, page: undefined })
            }
            onAdd={canCreate ? () => addQuote() : null}
          />
        ) : phone ? (
          <RatesCards rows={data.items} onOpen={open} onIntent={preloadMaterialSheet} />
        ) : (
          <RatesTable rows={data.items} onOpen={open} onIntent={preloadMaterialSheet} />
        )}
        {data && (
          <TeamPagination
            page={search.page ?? 1}
            pageSize={RATES_PAGE_SIZE}
            total={data.total}
            onPage={(page) => void go({ page: page > 1 ? page : undefined })}
          />
        )}
      </div>
      {canCreate && phone && (
        <div className="fixed inset-x-0 bottom-(--tabbar-height) z-30 border-t bg-background/95 px-4 py-2 md:hidden">
          <AddQuoteButton onClick={() => addQuote()} className="w-full shadow-lg" />
        </div>
      )}
      <LazyMaterialSheet
        materialId={search.sheet ? undefined : search.material}
        onClose={() => overlay.close(() => void go({ material: undefined }, true))}
        onAddQuote={canCreate ? addQuote : null}
      />
      <LazyQuoteSheet
        open={canCreate && search.sheet === 'quote'}
        presetId={search.material}
        onClose={() => overlay.close(() => void go({ sheet: undefined }, true))}
      />
    </div>
  )
}
