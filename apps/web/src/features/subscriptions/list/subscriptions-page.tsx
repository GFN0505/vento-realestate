import { useQuery } from '@tanstack/react-query'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { PageHeader } from '@vento/ui/components/page-header'
import { SearchField } from '@vento/ui/components/search-field'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { useEffect } from 'react'
import { useFeature } from '@/features/availability/use-available-features'
import { ContactsSkeleton, LoadError } from '@/features/contacts/contacts-states'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { CHIP_ROW } from '@/features/projects/costs/chip-row'
import { useCurrentProject } from '@/features/projects/filter/use-current-project'
import { usePageTitle } from '@/features/shell/use-page-title'
import { TeamPagination } from '@/features/team/team-pagination'
import { can } from '@/lib/permissions'
import { CHIPS, refundDueChip, SUBSCRIPTIONS_COPY, subscriptionsCount } from '../subscription-words'
import {
  SUBSCRIPTIONS_PAGE_SIZE,
  subscriptionsListInput,
  subscriptionsListQuery,
} from '../subscriptions-queries'
import type { SubscriptionsSearch } from '../subscriptions-search'
import { useSubscriptionsAddress } from '../use-subscriptions-address'
import { ReschedulePick } from './reschedule-pick-lazy'
import { SubscriptionsCards } from './subscriptions-cards'
import { NewSubscriptionButton, SubscriptionsEmpty } from './subscriptions-states'
import { SubscriptionsTable } from './subscriptions-table'
import { WaitingApproval } from './waiting-approval'

/**
 * Sales → Subscriptions (pattern: list, plan §8): every sale in the viewer's companies and
 * projects, following the shell's company and project. **New subscription** opens the stepped
 * sheet over the list (`?sheet=new`).
 */
export function SubscriptionsPage({ search }: { search: SubscriptionsSearch & Shell }) {
  usePageTitle(SUBSCRIPTIONS_COPY.title, { module: 'sales' })
  const perms = useEffectiveAccess().permissions
  const canCreate = can(perms, 'sales', 'create')
  // Slice 7: Finance's *Refund due* chip, with Finance view and payments' `finance`.
  const refunds = useFeature('finance') && can(perms, 'finance', 'view')
  const phone = useMediaQuery(PHONE_QUERY)
  const address = useSubscriptionsAddress()
  const project = useCurrentProject().project
  const input = subscriptionsListInput(search)
  const list = useQuery(subscriptionsListQuery(input))
  // The count rides on every list answer (whatever chip is on), in the same company and project.
  const refundDue = list.data?.refundDue ?? null
  const chips = refunds ? [...CHIPS, refundDueChip(refundDue)] : CHIPS
  const data = list.data
  const filtered = Boolean(search.q || search.status)
  const pastEnd = data !== undefined && data.items.length === 0 && data.total > 0
  useEffect(() => {
    if (pastEnd && search.page) address.filter({})
  }, [pastEnd, search.page, address])
  const where = project ? ` in ${project.name}` : ''
  const line = data ? `${subscriptionsCount(data.total)}${where}` : null

  return (
    <div className={cn('flex flex-col gap-5', canCreate && 'pb-24 md:pb-0')}>
      <PageHeader
        title={SUBSCRIPTIONS_COPY.title}
        description={line ?? <span className="invisible">Loading</span>}
        actions={
          canCreate && (
            <NewSubscriptionButton onClick={() => address.openNew({})} className="max-md:hidden" />
          )
        }
      />
      <div className="flex flex-col gap-2">
        <SearchField
          id="subscriptions-search"
          value={search.q}
          onSearch={(q) => address.filter({ q })}
          label={SUBSCRIPTIONS_COPY.search}
          placeholder={SUBSCRIPTIONS_COPY.search}
          className="shrink-0 sm:w-72"
        />
        <FilterChips
          label="Status"
          chips={chips}
          value={search.status ?? 'all'}
          onChange={(chip) => address.filter({ status: chip === 'all' ? undefined : chip })}
          className={CHIP_ROW}
        />
      </div>
      {data && data.waitingApproval > 0 && <WaitingApproval count={data.waitingApproval} />}
      <div
        aria-busy={list.isFetching || undefined}
        className={cn(
          'flex flex-col gap-4 transition-opacity duration-150',
          list.isPlaceholderData && list.isFetching && 'opacity-60',
        )}
      >
        {list.isError && !data ? (
          <LoadError
            message={SUBSCRIPTIONS_COPY.loadError}
            onRetry={() => void list.refetch()}
            retrying={list.isFetching}
          />
        ) : !data || pastEnd ? (
          <ContactsSkeleton phone={phone} />
        ) : data.items.length === 0 ? (
          <SubscriptionsEmpty
            filtered={filtered}
            ready={search.status === 'ready_to_allocate' && !search.q}
            refundDue={search.status === 'refund_due' && !search.q}
            onClear={() => address.filter({ q: undefined, status: undefined })}
            onNew={canCreate ? () => address.openNew({}) : null}
          />
        ) : phone ? (
          <SubscriptionsCards rows={data.items} />
        ) : (
          <SubscriptionsTable
            rows={data.items}
            sort={{ sort: input.sort, dir: input.dir }}
            onSort={(sort) =>
              address.filter({
                sort: sort === 'subscribed' ? undefined : sort,
                dir: sort === input.sort ? (input.dir === 'asc' ? 'desc' : 'asc') : undefined,
              })
            }
          />
        )}
        {data && (
          <TeamPagination
            page={search.page ?? 1}
            pageSize={SUBSCRIPTIONS_PAGE_SIZE}
            total={data.total}
            onPage={address.page}
          />
        )}
      </div>
      {canCreate && phone && (
        <div className="fixed inset-x-0 bottom-(--tabbar-height) z-30 border-t bg-background/95 px-4 py-2 md:hidden">
          <NewSubscriptionButton onClick={() => address.openNew({})} className="w-full shadow-lg" />
        </div>
      )}
      <ReschedulePick search={search} />
    </div>
  )
}

type Shell = { entity?: string; project?: string }
