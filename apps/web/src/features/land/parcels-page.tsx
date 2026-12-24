import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { PageHeader } from '@vento/ui/components/page-header'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { useEffect, useRef } from 'react'
import { useCurrentEntity } from '@/features/entity/use-current-entity'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { PAGE_SHORTCUT_EVENT } from '@/features/shell/shortcuts'
import { usePageTitle } from '@/features/shell/use-page-title'
import { TeamPagination } from '@/features/team/team-pagination'
import { useOverlayHistory } from '@/lib/overlay-history'
import { can } from '@/lib/permissions'
import { LAND_TITLE, parcelsSummaryLine } from './land-words'
import { LazyParcelSheet } from './parcel-sheet-lazy'
import { ParcelsCards } from './parcels-cards'
import { isFiltered, nextSort, PARCELS_PAGE_SIZE } from './parcels-list'
import { LazyParcelsMapView } from './parcels-map-view-lazy'
import { parcelsListQuery } from './parcels-queries'
import { type ParcelsSearch, validateParcelsSearch } from './parcels-search'
import { AddParcelButton, ParcelsEmpty, ParcelsError, ParcelsSkeleton } from './parcels-states'
import { ParcelsTable } from './parcels-table'
import { ParcelsToolbar } from './parcels-toolbar'
import { ParcelsViewButton, ParcelsViewToggle } from './parcels-view-toggle'
import { PickParcelHint } from './pick-hint'

const route = getRouteApi('/_app/_shell/land/')

/**
 * Land & title (boards LandTitle, LandTitleMobile; list archetype): every parcel the viewer's
 * companies hold, with where its title stands. Follows the company switcher (decision 0014).
 */
export function ParcelsPage() {
  usePageTitle(LAND_TITLE, { module: 'land' })
  const access = useEffectiveAccess()
  const phone = useMediaQuery(PHONE_QUERY)
  const raw = route.useSearch() as Record<string, unknown> & { entity?: string }
  const search: ParcelsSearch = { ...validateParcelsSearch(raw), entity: raw.entity }
  const navigate = route.useNavigate()
  const entity = useCurrentEntity()
  const list = useQuery(parcelsListQuery(search))
  const data = list.data
  const canAdd = can(access.permissions, 'land', 'create')
  const scoped = entity.entity && !entity.locked ? entity.entity : null

  const overlay = useOverlayHistory()
  const go = (patch: Partial<ParcelsSearch>, options?: { replace?: boolean }) =>
    navigate({
      search: (prev) => ({ ...prev, ...patch }),
      replace: options?.replace,
      // Picking a parcel on the map keeps the page where it is (its card may scroll into view).
      resetScroll: !('sel' in patch),
    })
  const update = (patch: Partial<ParcelsSearch>, options?: { replace?: boolean }) =>
    void go(patch, options)
  const add = () => overlay.opened(go({ sheet: 'add' }))
  useAddShortcut(canAdd, add)
  const map = search.view === 'map'
  // Each view is its own entry, so Back returns to the other; the selection goes with the map.
  const setView = (next: boolean) =>
    update({ view: next ? 'map' : undefined, sel: undefined, page: undefined })

  return (
    <div className="flex flex-col gap-5 pb-20 md:pb-0">
      <PageHeader
        title={LAND_TITLE}
        description={
          data ? (
            parcelsSummaryLine(data.summary)
          ) : list.isError ? null : (
            <Skeleton aria-hidden className="inline-block h-3.5 w-36 align-middle" />
          )
        }
        actions={
          <>
            <ParcelsViewToggle map={map} onView={setView} />
            {canAdd && <AddParcelButton onClick={add} />}
          </>
        }
        // Phones switch the view and add from the sticky bar (board LandTitleMobile).
        className="[&>div:last-child]:max-md:hidden"
      />
      <ParcelsToolbar search={search} update={update} />
      {canAdd && search.pick === 'encumbrance' && (
        <PickParcelHint onCancel={() => update({ pick: undefined }, { replace: true })} />
      )}
      {scoped && (
        <p className="-mt-1 flex flex-wrap items-center gap-x-2 text-[13px] text-muted-foreground">
          <span>
            Parcels in <span className="font-medium text-foreground">{scoped.name}</span>
          </span>
          <button
            type="button"
            onClick={() => entity.select(null)}
            className="rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:py-2"
          >
            Show all companies
          </button>
        </p>
      )}
      {map ? (
        <LazyParcelsMapView search={search} update={update} />
      ) : (
        <div
          aria-busy={list.isFetching || undefined}
          className={cn(
            'flex flex-col gap-4 transition-opacity duration-150',
            list.isPlaceholderData && list.isFetching && 'opacity-60',
          )}
        >
          {list.isError && !data ? (
            <ParcelsError onRetry={() => void list.refetch()} retrying={list.isFetching} />
          ) : !data ? (
            <ParcelsSkeleton phone={phone} />
          ) : data.items.length === 0 ? (
            <ParcelsEmpty
              filtered={isFiltered(search)}
              archivedOnly={search.filter === 'archived' && !search.q}
              encumberedOnly={
                !search.q && (search.filter === 'encumbered' || search.filter === 'blocked')
                  ? search.filter
                  : null
              }
              companyName={scoped?.name ?? null}
              onClear={() => update({ q: undefined, filter: undefined, page: undefined })}
              onAllCompanies={() => entity.select(null)}
              onAdd={canAdd ? add : null}
            />
          ) : phone ? (
            <ParcelsCards rows={data.items} search={search} />
          ) : (
            <ParcelsTable
              rows={data.items}
              search={search}
              onSort={(column) => update(nextSort(search, column), { replace: true })}
            />
          )}
          {data && (
            <TeamPagination
              page={search.page ?? 1}
              pageSize={PARCELS_PAGE_SIZE}
              total={data.total}
              onPage={(page) => update({ page: page > 1 ? page : undefined })}
            />
          )}
        </div>
      )}
      {phone && (
        // Phones: the primary action and the view sit above the tabs and the home indicator.
        <div
          data-sticky-bar
          className="fixed inset-x-0 bottom-(--tabbar-height) z-30 flex gap-2 px-4 pb-2 md:hidden"
        >
          {canAdd && (
            // Two thirds to the primary action, as on the board (inline: no new utility in Home's CSS).
            <div className="flex" style={{ flex: 2 }}>
              <AddParcelButton onClick={add} className="w-full shadow-lg" />
            </div>
          )}
          <ParcelsViewButton map={map} onView={setView} className="flex-1" />
        </div>
      )}
      <LazyParcelSheet
        open={canAdd && search.sheet === 'add'}
        parcel={null}
        onClose={() => overlay.close(() => update({ sheet: undefined }, { replace: true }))}
        onSaved={(parcel) =>
          // The new parcel opens with its tracker; Back returns to the list, not the sheet.
          void navigate({
            to: '/land/$parcelId',
            params: { parcelId: parcel.id },
            search: (prev) => ({ entity: prev.entity }),
            replace: true,
          })
        }
      />
    </div>
  )
}

/** `n` opens Add parcel, on this page only (listed under `?`). */
function useAddShortcut(enabled: boolean, add: () => void) {
  const latest = useRef(add)
  latest.current = add
  useEffect(() => {
    if (!enabled) return
    function onShortcut(event: Event) {
      if ((event as CustomEvent<string>).detail === 'land-add') latest.current()
    }
    window.addEventListener(PAGE_SHORTCUT_EVENT, onShortcut)
    return () => window.removeEventListener(PAGE_SHORTCUT_EVENT, onShortcut)
  }, [enabled])
}
