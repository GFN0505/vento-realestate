import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { EmptyState } from '@vento/ui/components/empty-state'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { NativeSelect } from '@vento/ui/components/native-select'
import { PageHeader } from '@vento/ui/components/page-header'
import { SearchField } from '@vento/ui/components/search-field'
import { uuidParam } from '@vento/ui/lib/search-params'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { TeamPagination } from '@vento/ui/team/pagination'
import { Button } from '@vento/ui/ui/button'
import { FileTextIcon, PlusIcon, SearchXIcon, StoreIcon, XIcon } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { ContactsSkeleton, LoadError } from '@/features/contacts/contacts-states'
import { useCurrentEntity } from '@/features/entity/use-current-entity'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { CHIP_ROW } from '@/features/projects/costs/chip-row'
import { projectOptionsQuery } from '@/features/projects/projects-queries'
import { usePageTitle } from '@/features/shell/use-page-title'
import { can } from '@/lib/permissions'
import { BillsCards } from './bills-cards'
import { BILLS_PAGE_SIZE, billsListInput, billsListQuery } from './bills-queries'
import type { BillsSearch } from './bills-search'
import { BillsTable } from './bills-table'
import { BILL_CHIP_EMPTY, BILL_CHIP_OPTIONS, BILLS_COPY } from './bills-words'
import { useBillsAddress } from './use-bills-address'

type Shell = { entity?: string }

const NO_FILTERS = { q: undefined, vendor: undefined, project: undefined }

/** **New bill** for Finance create: the top bar's company comes along. */
export function NewBillButton({ className }: { className?: string }) {
  return (
    <Button asChild className={cn('max-md:h-11', className)}>
      <Link
        to="/finance/bills/{-$billId}"
        params={{ billId: 'new' }}
        search={(prev) => ({ entity: (prev as Shell).entity })}
        preload="intent"
      >
        <PlusIcon aria-hidden />
        {BILLS_COPY.newBill}
      </Link>
    </Button>
  )
}

/**
 * Finance → Bills (list archetype; the page behind the overview's You owe, plan §7): chips To
 * pay (default) · Waiting for approval · Drafts · Paid · All, search by bill or invoice number,
 * a project filter, and a vendor filter when a link brought one. **New bill** for Finance
 * create (⌘K too). Follows the top bar's company; All companies shows each bill's company.
 */
export function BillsPage({ search }: { search: BillsSearch & Shell }) {
  usePageTitle(BILLS_COPY.title, { module: 'finance' })
  const canCreate = can(useEffectiveAccess().permissions, 'finance', 'create')
  const phone = useMediaQuery(PHONE_QUERY)
  const address = useBillsAddress()
  const current = useCurrentEntity()
  const entityId = uuidParam(search.entity)
  const list = useQuery(billsListQuery(billsListInput(search)))
  const projects = useQuery(projectOptionsQuery(entityId))
  const data = list.data
  const chip = search.chip ?? 'to_pay'
  const filtered = Boolean(search.q || search.vendor || search.project)
  const pastEnd = data !== undefined && data.items.length === 0 && data.total > 0
  const filterRef = useRef(address.filter)
  filterRef.current = address.filter
  // Past the last page (rows left since): back to page 1, once (address changes each render).
  const backToFirst = pastEnd && Boolean(search.page)
  useEffect(() => {
    if (backToFirst) filterRef.current({})
  }, [backToFirst])
  const vendorName = data?.items.find((r) => r.vendor.id === search.vendor)?.vendor.name
  // ⌘K's Record bill payment: To pay with "Pick a bill to pay."; a bill opens on its sheet.
  const picking = search.pick === 'pay' && chip === 'to_pay' && canCreate

  return (
    <div className={cn('flex flex-col gap-5', canCreate && 'pb-24 md:pb-0')}>
      <PageHeader
        title={BILLS_COPY.title}
        description={current.entity?.name}
        actions={canCreate && <NewBillButton className="max-md:hidden" />}
      />
      <div className="flex flex-col gap-2">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <SearchField
            id="bills-search"
            value={search.q}
            onSearch={(q) => address.filter({ q })}
            label={BILLS_COPY.search}
            placeholder={BILLS_COPY.searchPlaceholder}
            maxLength={40}
            className="shrink-0 sm:w-80"
          />
          {projects.data && projects.data.items.length > 1 && (
            <div className="sm:w-60">
              <label htmlFor="bills-project" className="sr-only">
                Project
              </label>
              <NativeSelect
                id="bills-project"
                value={search.project ?? ''}
                onChange={(e) => address.filter({ project: e.target.value || undefined })}
              >
                <option value="">All projects</option>
                {projects.data.items.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}
        </div>
        <FilterChips
          label="Bills"
          chips={BILL_CHIP_OPTIONS}
          value={chip}
          onChange={(next) => address.filter({ chip: next === 'to_pay' ? undefined : next })}
          className={CHIP_ROW}
        />
        {picking && (
          <p role="status" className="font-medium text-[13px] text-muted-foreground">
            {BILLS_COPY.pickBill}
          </p>
        )}
        {search.vendor && (
          <button
            type="button"
            onClick={() => address.filter({ vendor: undefined })}
            aria-label={`Remove vendor filter: ${vendorName ?? 'this vendor'}`}
            className="inline-flex h-11 w-fit shrink-0 items-center gap-1.5 rounded-full border border-selected-border bg-selected px-3.5 font-semibold text-[13px] text-selected-foreground outline-hidden transition-colors hover:bg-selected/80 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:h-8"
          >
            <StoreIcon aria-hidden className="size-3.5" />
            {vendorName ?? 'One vendor'}
            <XIcon aria-hidden className="size-3.5" />
          </button>
        )}
      </div>
      <div
        aria-busy={list.isFetching || undefined}
        className={cn(
          'flex flex-col gap-4 transition-opacity duration-150',
          list.isPlaceholderData && list.isFetching && 'opacity-60',
        )}
      >
        {list.isError && !data ? (
          <LoadError
            message={BILLS_COPY.loadError}
            onRetry={() => void list.refetch()}
            retrying={list.isFetching}
          />
        ) : !data || pastEnd ? (
          <ContactsSkeleton phone={phone} />
        ) : data.items.length === 0 ? (
          filtered ? (
            <EmptyState
              icon={SearchXIcon}
              action={
                <Button
                  variant="outline"
                  onClick={() => address.filter(NO_FILTERS)}
                  className="max-md:h-11"
                >
                  {BILLS_COPY.clearFilters}
                </Button>
              }
            >
              {BILLS_COPY.filteredEmpty}
            </EmptyState>
          ) : (
            <EmptyState
              icon={FileTextIcon}
              action={canCreate && (chip === 'all' || chip === 'drafts') && <NewBillButton />}
            >
              {BILL_CHIP_EMPTY[chip]}
            </EmptyState>
          )
        ) : phone ? (
          <BillsCards rows={data.items} pick={picking} />
        ) : (
          <BillsTable rows={data.items} companies={!entityId} pick={picking} />
        )}
        {data && (
          <TeamPagination
            page={search.page ?? 1}
            pageSize={BILLS_PAGE_SIZE}
            total={data.total}
            onPage={address.page}
          />
        )}
      </div>
      {canCreate && phone && (
        <div className="fixed inset-x-0 bottom-(--tabbar-height) z-30 border-t bg-background/95 px-4 py-2 md:hidden">
          <NewBillButton className="w-full shadow-lg" />
        </div>
      )}
    </div>
  )
}
