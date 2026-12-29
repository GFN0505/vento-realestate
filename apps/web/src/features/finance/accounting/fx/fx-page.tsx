import { useQuery } from '@tanstack/react-query'
import { PageHeader } from '@vento/ui/components/page-header'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { TeamPagination } from '@vento/ui/team/pagination'
import { Button } from '@vento/ui/ui/button'
import { PlusIcon } from 'lucide-react'
import { useEffect } from 'react'
import { LoadError } from '@/features/contacts/contacts-states'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { usePageTitle } from '@/features/shell/use-page-title'
import { useReturnFocus } from '@/lib/use-return-focus'
import { canAddFxRates, canChangeFxRates } from '../accounting-nav'
import { useAccountingCompany } from '../company-pick'
import { ADD_ATTR, addRateButton } from './fx-focus'
import {
  FX_PAGE_SIZE,
  fxAnyWithdrawnQuery,
  fxLatestQuery,
  fxListInput,
  fxListQuery,
} from './fx-queries'
import { fxRoute } from './fx-route'
import { isFiltered, validateFxSearch } from './fx-search'
import { FxSheetsDoor, loadFxSheets } from './fx-sheets-door'
import { FxEmpty, FxFilteredEmpty, FxOnlyWithdrawn, FxSkeleton } from './fx-states'
import { FxToolbar } from './fx-toolbar'
import { FX_COPY } from './fx-words'
import { LatestStrip } from './latest-strip'
import type { RowActions } from './rate-row-menu'
import { RatesCards } from './rates-cards'
import { RatesTable } from './rates-table'
import { RevalueCard } from './revalue-card'
import { useFxAddress } from './use-fx-address'
import { useRemoveRate } from './use-remove-rate'

/** Opening a sheet starts its chunk early: on hover, press or focus of what opens it. */
const warm = {
  onPointerEnter: () => void loadFxSheets().catch(() => {}),
  onPointerDown: () => void loadFxSheets().catch(() => {}),
  onFocus: () => void loadFxSheets().catch(() => {}),
}

/**
 * Finance → Accounting → FX rates (board FXRates; plan §7): what is offered today per currency,
 * then every rate, newest date first, 50 a page. **Add rate** for Accounting create; a row's ⋯
 * corrects, removes or withdraws for Accounting edit with every company. Sheets open from the
 * address, so Back closes them.
 */
export function FxPage() {
  usePageTitle(FX_COPY.title, { module: 'finance' })
  const raw = fxRoute.useSearch() as Record<string, unknown> & { entity?: string }
  const search = validateFxSearch(raw)
  // The top bar's company, for the Revalue card (rates themselves are the organization's).
  const company = useAccountingCompany(raw.entity)
  const access = useEffectiveAccess()
  const canAdd = canAddFxRates(access)
  const canChange = canChangeFxRates(access)
  const phone = useMediaQuery(PHONE_QUERY)
  const address = useFxAddress()
  const list = useQuery(fxListQuery(fxListInput(search)))
  const latest = useQuery(fxLatestQuery())
  // The previous filters' rows while the new ones read: never taken for "no rates".
  const data = list.isPlaceholderData ? undefined : list.data
  const shown = list.data
  const unfiltered = !isFiltered(search) && !search.withdrawn
  // No live rates and no filter: are there withdrawn ones Show withdrawn could reach?
  const probe = useQuery(fxAnyWithdrawnQuery(data !== undefined && data.total === 0 && unfiltered))
  const pastEnd = data !== undefined && data.items.length === 0 && data.total > 0
  const { correctPage } = address
  useEffect(() => {
    if (pastEnd && search.page) correctPage(1)
  }, [pastEnd, search.page, correctPage])
  const removing = useRemoveRate((r) => address.open('withdraw', { rate: r.id }), canAdd)
  useReturnFocus(search.sheet !== undefined, addRateButton)
  const actions: RowActions = {
    canChange,
    busy: removing.busy,
    onCorrect: (r) => address.open('correct', { rate: r.id }),
    onRemove: (r, trigger) => void removing.remove(r, trigger),
    onWithdraw: (r) => address.open('withdraw', { rate: r.id }),
  }
  const add = canAdd ? () => address.open('add') : null
  // Nothing to filter or read yet: the empty state alone, without a strip of three "No rate".
  const empty = data !== undefined && data.total === 0 && unfiltered
  const none = empty && probe.data?.total === 0
  // Still finding out whether withdrawn rates exist: the skeleton, not a guess.
  const asking = empty && !probe.data && !probe.isError
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={FX_COPY.title}
        description={FX_COPY.description}
        className="flex-nowrap items-start"
        actions={
          add &&
          !none && (
            <Button onClick={add} {...warm} {...{ [ADD_ATTR]: '' }} className="max-md:h-11">
              <PlusIcon aria-hidden />
              {FX_COPY.addRate}
            </Button>
          )
        }
      />
      {!none && (
        <LatestStrip
          query={latest}
          onAdd={canAdd ? (currency) => address.open('add', { preset: { currency } }) : null}
        />
      )}
      {!none && <FxToolbar search={search} address={address} />}
      <div
        aria-busy={list.isFetching || probe.isFetching || undefined}
        className={cn(
          'flex flex-col gap-4 transition-opacity duration-150',
          list.isPlaceholderData && list.isFetching && 'opacity-60',
        )}
      >
        {list.isError && !shown ? (
          <LoadError
            message={FX_COPY.loadError}
            onRetry={() => void list.refetch()}
            retrying={list.isFetching}
          />
        ) : !shown || pastEnd || asking || (!data && shown.items.length === 0) ? (
          <FxSkeleton phone={phone} />
        ) : none ? (
          <FxEmpty onAdd={add} />
        ) : empty ? (
          <FxOnlyWithdrawn onShow={() => address.filter({ withdrawn: true })} />
        ) : shown.items.length === 0 ? (
          <FxFilteredEmpty onClear={address.clear} />
        ) : phone ? (
          <RatesCards rows={shown.items} actions={actions} />
        ) : (
          <RatesTable rows={shown.items} actions={actions} />
        )}
        {shown && !none && (
          <TeamPagination
            page={search.page ?? 1}
            pageSize={FX_PAGE_SIZE}
            total={shown.total}
            onPage={address.page}
          />
        )}
      </div>
      {canAdd && !none && data !== undefined && <RevalueCard entityId={company} />}
      <FxSheetsDoor
        search={search}
        rows={shown?.items}
        settled={data !== undefined}
        canAdd={canAdd}
        canChange={canChange}
        address={address}
      />
    </div>
  )
}
