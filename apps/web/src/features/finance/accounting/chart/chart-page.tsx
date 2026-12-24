import { useQuery, useQueryClient } from '@tanstack/react-query'
import { PageHeader } from '@vento/ui/components/page-header'
import { uuidParam } from '@vento/ui/lib/search-params'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { TeamPagination } from '@vento/ui/team/pagination'
import { Button } from '@vento/ui/ui/button'
import { TooltipProvider } from '@vento/ui/ui/tooltip'
import { PlusIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { LoadError } from '@/features/contacts/contacts-states'
import { entitiesQuery, useCurrentEntity } from '@/features/entity/use-current-entity'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { ReadOnlyNote } from '@/features/settings/read-only-note'
import { usePageTitle } from '@/features/shell/use-page-title'
import { canChangeChart, canSwitchAccounts } from '../accounting-nav'
import { AccountSheet } from './account-sheet'
import { ChartGroups } from './chart-groups'
import { ChartCompanyLine, ReadyAlert, useReadyAlert } from './chart-notes'
import { CHART_PAGE_SIZE, chartCodesQuery, chartListInput, chartListQuery } from './chart-queries'
import { chartRoute } from './chart-route'
import { validateChartSearch } from './chart-search'
import { ChartEmpty, ChartSkeleton } from './chart-states'
import { ChartToolbar } from './chart-toolbar'
import { CHART_COPY } from './chart-words'
import { useChartActions } from './use-chart-actions'
import { useChartAddress } from './use-chart-address'

/**
 * Finance → Accounting → Chart of accounts (`pattern`: list archetype grouped like Bank accounts,
 * plan §7, SCREENS row 174): the group's one chart by class, switched on per company. Accounting
 * edit with every company adds, renames, archives and restores; Accounting edit switches an
 * account on or off in a company; Accounting view reads. Codes show here only (decision 0059).
 */
export function ChartPage() {
  usePageTitle(CHART_COPY.title, { module: 'finance' })
  const access = useEffectiveAccess()
  const canChange = canChangeChart(access)
  const canSwitch = canSwitchAccounts(access)
  const phone = useMediaQuery(PHONE_QUERY)
  const raw = chartRoute.useSearch() as Record<string, unknown> & { entity?: string }
  const { sheet, account, ...search } = validateChartSearch(raw)
  const picked = uuidParam(raw.entity)
  const address = useChartAddress()
  const list = useQuery(chartListQuery(chartListInput({ ...search, entity: picked })))
  const entities = useQuery(entitiesQuery())
  // Undefined while loading, null if it failed: never "Off" for want of the list.
  const companies = entities.data
    ? entities.data.items.map((c) => ({ id: c.id, name: c.name }))
    : entities.isError
      ? null
      : undefined
  // A member with one company has it chosen, whatever the address says.
  const current = useCurrentEntity()
  const chosen = picked ?? (current.locked ? current.entity?.id : undefined)
  const actions = useChartActions()
  const queryClient = useQueryClient()
  // Add account's "6150 is free" needs every code: read on the way to the button.
  const warmCodes = () => void queryClient.prefetchQuery(chartCodesQuery())
  const data = list.data
  // The chips keep their last counts through a failed read.
  const [counts, setCounts] = useState(data?.counts)
  if (data && data.counts !== counts) setCounts(data.counts)
  const ready = useReadyAlert(data !== undefined)
  const filtered = Boolean(search.q || search.class)
  const pastEnd = data !== undefined && data.items.length === 0 && data.total > 0
  useEffect(() => {
    if (pastEnd && search.page) address.filter({})
  }, [pastEnd, search.page, address])
  const target = !canChange
    ? undefined
    : sheet === 'add-account'
      ? 'add'
      : sheet === 'rename'
        ? data?.items.find((a) => a.id === account && !a.archived && !a.bankAccount)
        : undefined
  const company = chosen ? companies?.find((c) => c.id === chosen) : undefined

  return (
    <TooltipProvider>
      <div className={cn('flex flex-col gap-5', canChange && 'pb-20 md:pb-0')}>
        <PageHeader
          title={CHART_COPY.title}
          description={CHART_COPY.description}
          actions={
            canChange && (
              <AddButton onClick={address.add} onWarm={warmCodes} className="max-md:hidden" />
            )
          }
        />
        {ready.shown && <ReadyAlert onDismiss={ready.dismiss} />}
        {!canChange && (
          <ReadOnlyNote>{canSwitch ? CHART_COPY.readOnlySwitch : CHART_COPY.readOnly}</ReadOnlyNote>
        )}
        <ChartToolbar search={search} counts={counts} update={address.filter} />
        {company && <ChartCompanyLine name={company.name} />}
        <div
          aria-busy={list.isFetching || undefined}
          className={cn(
            'flex flex-col gap-4 transition-opacity duration-150',
            list.isPlaceholderData && list.isFetching && 'opacity-60',
          )}
        >
          {list.isError && !data ? (
            <LoadError
              message={CHART_COPY.loadError}
              onRetry={() => void list.refetch()}
              retrying={list.isFetching}
            />
          ) : !data || pastEnd ? (
            <ChartSkeleton />
          ) : data.items.length === 0 ? (
            <ChartEmpty
              filtered={filtered}
              archived={search.show === 'archived'}
              onClear={() => address.filter({ q: undefined, class: undefined })}
            />
          ) : (
            <ChartGroups
              rows={data.items}
              complete={data.total <= data.items.length}
              phone={phone}
              companies={companies}
              chosen={chosen}
              canChange={canChange}
              canSwitch={canSwitch}
              actions={actions}
              onRename={address.rename}
            />
          )}
          {data && (
            <TeamPagination
              page={search.page ?? 1}
              pageSize={CHART_PAGE_SIZE}
              total={data.total}
              onPage={address.page}
            />
          )}
        </div>
        {canChange && (
          <div className="fixed inset-x-0 bottom-(--tabbar-height) z-30 border-t bg-background/95 px-4 py-2 md:hidden">
            <AddButton onClick={address.add} onWarm={warmCodes} className="w-full shadow-lg" />
          </div>
        )}
        <AccountSheet target={target} onClose={address.close} />
        <p role="status" className="sr-only">
          {actions.said}
        </p>
      </div>
    </TooltipProvider>
  )
}

type AddProps = { onClick: () => void; onWarm: () => void; className?: string }

function AddButton({ onClick, onWarm, className }: AddProps) {
  return (
    <Button
      onClick={onClick}
      onPointerEnter={onWarm}
      onFocus={onWarm}
      className={cn('max-md:h-11', className)}
    >
      <PlusIcon aria-hidden />
      {CHART_COPY.add}
    </Button>
  )
}
