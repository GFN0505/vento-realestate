import { useQuery } from '@tanstack/react-query'
import type { ApplicationRow } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { PageHeader } from '@vento/ui/components/page-header'
import { SearchField } from '@vento/ui/components/search-field'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { useEffect, useState } from 'react'
import { ContactsSkeleton, LoadError } from '@/features/contacts/contacts-states'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { CHIP_ROW } from '@/features/projects/costs/chip-row'
import { useCurrentProject } from '@/features/projects/filter/use-current-project'
import { usePageTitle } from '@/features/shell/use-page-title'
import { TeamPagination } from '@/features/team/team-pagination'
import { can } from '@/lib/permissions'
import { BuyersTabs } from '../buyers/buyers-tabs'
import { ApplicationsCards } from './applications-cards'
import {
  APPLICATIONS_PAGE_SIZE,
  applicationsListInput,
  applicationsListQuery,
} from './applications-queries'
import type { ApplicationsSearch } from './applications-search'
import { ApplicationsEmpty, SendFormButton } from './applications-states'
import { ApplicationsTable } from './applications-table'
import { APPLICATIONS_COPY, applicationsLine, CHIPS } from './applications-words'
import { useApplicationsAddress } from './use-applications-address'
import type { useLinkActions } from './use-link-actions'

type Shell = { entity?: string; project?: string }

/**
 * Where focus goes when the Withdraw confirm closes: the row's ⋯ it came from, or (once the row
 * has nothing left to act on) the search box.
 */
const rowTrigger = (row: ApplicationRow | null) => ({
  get current(): HTMLElement | null {
    const trigger = row
      ? document.querySelector<HTMLElement>(`[aria-label="Actions for ${row.number}"]`)
      : null
    return trigger ?? document.getElementById('applications-search')
  },
})

type Props = {
  search: ApplicationsSearch & Shell
  links: ReturnType<typeof useLinkActions>
  onSend: () => void
}

/**
 * Sales → Buyers → Applications (pattern: list, plan §8): every form sent in the viewer's
 * companies and projects, following the shell's company and project. **Send application form**
 * opens the sheet over the list (`?sheet=send`).
 */
export function ApplicationsPage({ search, links, onSend }: Props) {
  usePageTitle(APPLICATIONS_COPY.title, { module: 'sales' })
  const canSend = can(useEffectiveAccess().permissions, 'sales', 'create')
  const phone = useMediaQuery(PHONE_QUERY)
  const address = useApplicationsAddress()
  const project = useCurrentProject().project
  const input = applicationsListInput(search)
  const list = useQuery(applicationsListQuery(input))
  const data = list.data
  // The row stays while the confirm animates out, so its words don't change as it goes.
  const [withdrawing, setWithdrawing] = useState<ApplicationRow | null>(null)
  const [asking, setAsking] = useState(false)
  const filtered = Boolean(search.q || search.chip)
  const pastEnd = data !== undefined && data.items.length === 0 && data.total > 0
  useEffect(() => {
    if (pastEnd && search.page) address.filter({})
  }, [pastEnd, search.page, address])
  const where = project ? ` in ${project.name}` : ''
  const line = data ? `${applicationsLine(data.total, filtered ? 0 : data.toReview)}${where}` : null
  const askWithdraw = (row: ApplicationRow) => {
    setWithdrawing(row)
    setAsking(true)
  }
  const actions = canSend ? { ...links, withdraw: askWithdraw } : null

  return (
    <div className={cn('flex flex-col gap-5', canSend && 'pb-24 md:pb-0')}>
      <PageHeader
        title={APPLICATIONS_COPY.title}
        description={line ?? <span className="invisible">Loading</span>}
        actions={canSend && <SendFormButton onClick={onSend} className="max-md:hidden" />}
      />
      <BuyersTabs current="applications" />
      <div className="flex flex-col gap-2">
        <SearchField
          id="applications-search"
          value={search.q}
          onSearch={(q) => address.filter({ q })}
          label={APPLICATIONS_COPY.search}
          placeholder={APPLICATIONS_COPY.search}
          className="shrink-0 sm:w-72"
        />
        <FilterChips
          label="Status"
          chips={CHIPS}
          value={search.chip ?? 'all'}
          onChange={(chip) => address.filter({ chip: chip === 'all' ? undefined : chip })}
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
          <LoadError
            message={APPLICATIONS_COPY.loadError}
            onRetry={() => void list.refetch()}
            retrying={list.isFetching}
          />
        ) : !data || pastEnd ? (
          <ContactsSkeleton phone={phone} />
        ) : data.items.length === 0 ? (
          <ApplicationsEmpty
            filtered={filtered}
            onClear={() => address.filter({ q: undefined, chip: undefined })}
            onSend={canSend ? onSend : null}
          />
        ) : phone ? (
          <ApplicationsCards rows={data.items} actions={actions} />
        ) : (
          <ApplicationsTable
            rows={data.items}
            actions={actions}
            sort={{ sort: input.sort, dir: input.dir }}
            onSort={(sort) =>
              address.filter({
                sort: sort === 'sent' ? undefined : sort,
                // A second press on the same column turns it round.
                dir: sort === input.sort ? (input.dir === 'asc' ? 'desc' : 'asc') : undefined,
              })
            }
          />
        )}
        {data && (
          <TeamPagination
            page={search.page ?? 1}
            pageSize={APPLICATIONS_PAGE_SIZE}
            total={data.total}
            onPage={address.page}
          />
        )}
      </div>
      {canSend && phone && (
        <div className="fixed inset-x-0 bottom-(--tabbar-height) z-30 border-t bg-background/95 px-4 py-2 md:hidden">
          <SendFormButton onClick={onSend} className="w-full shadow-lg" />
        </div>
      )}
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={`Withdraw the ${withdrawing?.number ?? ''} link?`}
        confirmLabel={APPLICATIONS_COPY.withdraw}
        destructive
        returnFocus={rowTrigger(withdrawing)}
        onConfirm={() => {
          if (withdrawing) void links.withdraw(withdrawing)
          setAsking(false)
        }}
      >
        It stops working at once
        {withdrawing?.applicantName ? ` and ${withdrawing.applicantName} can't use it` : ''}. You
        can send a new one.
      </ConfirmDialog>
    </div>
  )
}
