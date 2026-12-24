import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import type { PriceOverview } from '@vento/shared'
import { EmptyState } from '@vento/ui/components/empty-state'
import { PageHeader } from '@vento/ui/components/page-header'
import { uuidParam } from '@vento/ui/lib/search-params'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { CalendarPlusIcon, PlusIcon, TagIcon } from 'lucide-react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { useCurrentProject } from '@/features/projects/filter/use-current-project'
import { usePageTitle } from '@/features/shell/use-page-title'
import { useOverlayHistory } from '@/lib/overlay-history'
import { can } from '@/lib/permissions'
import { ProjectPicker } from '../units/project-picker'
import { priceOverviewQuery } from '../units/units-queries'
import { UnitsError } from '../units/units-states'
import { LazyPriceListSheet, preloadPriceListSheet } from './price-list-lazy'
import type { PriceListSheetKind, PriceListsSearch } from './price-lists-search'
import { Charges, PriceCards, PriceMatrix } from './price-matrix'
import { PRICE_LISTS_COPY, priceListsLine } from './price-words'

const route = getRouteApi('/_app/_shell/sales/price-lists')

type Columns = PriceOverview['columns']

/** Every list carries the same charges (names, amounts and when due). */
function sameCharges(columns: Columns): boolean {
  const key = (c: Columns[number]) =>
    JSON.stringify(c.charges.map(({ position: _, ...rest }) => rest))
  return columns.length > 1 && columns.every((c) => key(c) === key(columns[0] ?? c))
}

/**
 * Sales → Price lists (boards PriceList, PriceListMobile): one project's lists side by side, with
 * **New price list** and **Schedule next phase**. A list opens its sheet; approved prices never
 * change, and a signed price never changes either.
 */
export function PriceListsPage() {
  usePageTitle(PRICE_LISTS_COPY.title, { module: 'sales' })
  const canEdit = can(useEffectiveAccess().permissions, 'sales', 'edit')
  const phone = useMediaQuery(PHONE_QUERY)
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const overlay = useOverlayHistory()
  const projects = useCurrentProject()
  const projectId = uuidParam(search.project)
  const query = useQuery({ ...priceOverviewQuery(projectId ?? ''), enabled: Boolean(projectId) })
  const data = query.data
  const name = projects.project?.name ?? ''
  const draft = data?.columns.find((c) => c.phase === 'draft')
  const approved = data?.columns.some((c) => c.phase !== 'draft') ?? false
  const go = (patch: PriceListsSearch) =>
    overlay.opened(navigate({ search: (prev) => ({ ...prev, ...patch }) }))
  const open = (list: string) => go({ list, sheet: undefined })
  const start = (sheet: PriceListSheetKind) => go({ sheet, list: undefined })
  const close = () =>
    overlay.close(
      () =>
        void navigate({
          search: (prev) => ({ ...prev, list: undefined, sheet: undefined }),
          replace: true,
        }),
    )
  const intent = { onPointerEnter: preloadPriceListSheet, onFocus: preloadPriceListSheet }
  const actions =
    canEdit && projectId && data && data.rows.length > 0 ? (
      draft ? (
        // "Open draft" only while it can be changed; waiting, it's read (UI review U2).
        <Button onClick={() => open(draft.id)} {...intent} className="max-md:h-11">
          {draft.waiting ? `View ${draft.name}` : PRICE_LISTS_COPY.openDraft}
        </Button>
      ) : (
        <>
          <Button
            variant={approved ? 'outline' : 'default'}
            onClick={() => start('new')}
            {...intent}
            className="max-md:h-11"
          >
            <PlusIcon aria-hidden />
            {PRICE_LISTS_COPY.newList}
          </Button>
          {approved && (
            <Button onClick={() => start('next')} {...intent} className="max-md:h-11">
              <CalendarPlusIcon aria-hidden />
              {PRICE_LISTS_COPY.nextPhase}
            </Button>
          )}
        </>
      )
    ) : undefined

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={PRICE_LISTS_COPY.title}
        description={
          !projectId ? (
            PRICE_LISTS_COPY.pick
          ) : data && name ? (
            priceListsLine(name, data.columns)
          ) : (
            <Skeleton aria-hidden className="inline-block h-3.5 w-64 max-w-full align-middle" />
          )
        }
        actions={actions}
      />
      {!projectId ? (
        <ProjectPicker to="/sales/price-lists" addAction={null} />
      ) : query.isError && !data ? (
        <UnitsError
          message={PRICE_LISTS_COPY.loadError}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : !data ? (
        <Skeleton aria-hidden className="h-64 w-full rounded-[10px]" />
      ) : data.rows.length === 0 ? (
        <EmptyState
          icon={TagIcon}
          action={
            <Button asChild variant="outline" className="max-md:h-11">
              <Link to="/sales/units">Go to Units</Link>
            </Button>
          }
        >
          {PRICE_LISTS_COPY.noUnits}
        </EmptyState>
      ) : data.columns.length === 0 ? (
        <EmptyState icon={TagIcon} action={actions}>
          {PRICE_LISTS_COPY.empty}
        </EmptyState>
      ) : (
        <>
          {phone ? (
            <PriceCards overview={data} onOpen={open} />
          ) : (
            <PriceMatrix overview={data} onOpen={open} />
          )}
          {!phone && data.columns.some((c) => c.charges.length > 0) && (
            <section
              aria-labelledby="charges"
              className="flex flex-col gap-2 rounded-[10px] border bg-card p-4 sm:p-5"
            >
              <h2 id="charges" className="font-heading font-semibold text-[15px]">
                Charges
              </h2>
              {sameCharges(data.columns) && data.columns[0] ? (
                // The same on every list: said once (UI review).
                <div className="flex flex-col gap-1">
                  <span className="font-semibold text-[13px]">On every list</span>
                  <Charges column={data.columns[0]} />
                </div>
              ) : (
                data.columns.map((c) => (
                  <div
                    key={c.id}
                    className="flex flex-col gap-1 border-t pt-2 first:border-t-0 first:pt-0"
                  >
                    <span className="font-semibold text-[13px]">{c.name}</span>
                    {c.charges.length > 0 ? (
                      <Charges column={c} />
                    ) : (
                      <span className="text-muted-foreground text-xs">No charges</span>
                    )}
                  </div>
                ))
              )}
            </section>
          )}
          <p className="text-[13px] text-muted-foreground">{PRICE_LISTS_COPY.signed}</p>
        </>
      )}
      {projectId && (
        <LazyPriceListSheet
          projectId={projectId}
          projectName={name}
          listId={search.list}
          kind={search.sheet}
          onCreated={(list) =>
            overlay.replaced(
              navigate({ search: (prev) => ({ ...prev, list, sheet: undefined }), replace: true }),
            )
          }
          onNextPhase={() =>
            overlay.replaced(
              navigate({
                search: (prev) => ({ ...prev, list: undefined, sheet: 'next' }),
                replace: true,
              }),
            )
          }
          onClose={close}
        />
      )}
    </div>
  )
}
