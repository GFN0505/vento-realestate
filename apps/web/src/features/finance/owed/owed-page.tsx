import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { PageHeader } from '@vento/ui/components/page-header'
import { useOnline } from '@vento/ui/lib/connection'
import { uuidParam } from '@vento/ui/lib/search-params'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { ArrowLeftIcon } from 'lucide-react'
import { useEffect } from 'react'
import { ContactsSkeleton, LoadError } from '@/features/contacts/contacts-states'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { useCurrentProject } from '@/features/projects/filter/use-current-project'
import {
  LazySendReminderSheet,
  preloadSendReminder,
} from '@/features/sales/overdue/send-reminder-lazy'
import { canViewModule } from '@/features/shell/nav'
import { usePageTitle } from '@/features/shell/use-page-title'
import { TeamPagination } from '@/features/team/team-pagination'
import { can } from '@/lib/permissions'
import { OwedCards } from './owed-cards'
import type { OwedActions } from './owed-cells'
import { OWED_PAGE_SIZE, owedListInput, owedListQuery } from './owed-queries'
import { owedRoute } from './owed-route'
import { validateOwedSearch } from './owed-search'
import { OwedEmpty } from './owed-states'
import { OwedTable } from './owed-table'
import { OwedToolbar } from './owed-toolbar'
import { OWED_COPY, owedCurrencyLine, owedTotalsLine } from './owed-words'
import { useOwedAddress } from './use-owed-address'

type Shell = { entity?: string; project?: string }

const back =
  'inline-flex w-fit items-center gap-1 rounded-sm font-semibold text-[13px] text-muted-foreground outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:-mb-3 max-md:min-h-11'

/**
 * Finance → Buyers who owe (pattern: list from Overdue buyers, plan §6, row 164): active sales
 * with something overdue or due in the next 7 days, by how much and how long. **Send reminder**
 * per buyer for Finance create, through Finance's own procedures. Follows the top bar's company
 * and project; 25 a page. Finance's money view: no calls, promises or segments.
 */
export function OwedPage() {
  usePageTitle(OWED_COPY.title, { module: 'finance' })
  const access = useEffectiveAccess()
  const perms = access.permissions
  // Without Projects view there's no project filter: no project options are read, and a
  // `?project=` in the address doesn't narrow the list.
  const projects = canViewModule(access, 'projects')
  const online = useOnline()
  const phone = useMediaQuery(PHONE_QUERY)
  const raw = owedRoute.useSearch() as Record<string, unknown> & Shell
  const { sheet, sale, ...search } = validateOwedSearch(raw)
  const address = useOwedAddress()
  const list = useQuery(
    owedListQuery(owedListInput({ ...search, entity: raw.entity, project: raw.project }, projects)),
  )
  const data = list.data
  const canRemind = can(perms, 'finance', 'create')
  const filtered = Boolean(search.q)
  const pastEnd = data !== undefined && data.items.length === 0 && data.total > 0
  useEffect(() => {
    if (pastEnd && search.page) address.filter({})
  }, [pastEnd, search.page, address])
  const perCurrency = data ? owedCurrencyLine(data.totals) : null
  const actions: OwedActions = {
    onRemind: canRemind ? address.remind : null,
    canOpenSale: can(perms, 'sales', 'view'),
    online,
  }
  // One company picked: every row is theirs, so the column goes.
  const showCompany = !uuidParam(raw.entity)

  return (
    <div className="flex flex-col gap-5">
      <Link
        to="/finance"
        search={(prev) => ({ entity: prev.entity })}
        preload="intent"
        className={back}
      >
        <ArrowLeftIcon aria-hidden className="size-4" />
        {OWED_COPY.back}
      </Link>
      <PageHeader
        title={OWED_COPY.title}
        description={
          data ? (
            <span className="flex flex-col">
              <span className="tabular-nums">
                {data.total === 0 ? (
                  '\u00a0'
                ) : (
                  <>
                    {owedTotalsLine(data.totals)}
                    {projects && <ProjectWhere />}
                  </>
                )}
              </span>
              {perCurrency && <span className="text-xs tabular-nums">{perCurrency}</span>}
            </span>
          ) : (
            <span className="invisible">Loading</span>
          )
        }
      />
      <OwedToolbar search={search} counts={data?.counts} update={address.filter} />
      <div
        aria-busy={list.isFetching || undefined}
        onPointerEnter={canRemind ? preloadSendReminder : undefined}
        className={cn(
          'flex flex-col gap-4 transition-opacity duration-150',
          list.isPlaceholderData && list.isFetching && 'opacity-60',
        )}
      >
        {list.isError && !data ? (
          <LoadError
            message={OWED_COPY.loadError}
            onRetry={() => void list.refetch()}
            retrying={list.isFetching}
          />
        ) : !data || pastEnd ? (
          <ContactsSkeleton phone={phone} />
        ) : data.items.length === 0 ? (
          <OwedEmpty
            show={search.show}
            filtered={filtered}
            onClear={() => address.filter({ q: undefined, show: undefined })}
          />
        ) : phone ? (
          <OwedCards rows={data.items} actions={actions} showCompany={showCompany} />
        ) : (
          <OwedTable rows={data.items} actions={actions} showCompany={showCompany} />
        )}
        {data && (
          <TeamPagination
            page={search.page ?? 1}
            pageSize={OWED_PAGE_SIZE}
            total={data.total}
            onPage={address.page}
          />
        )}
      </div>
      <LazySendReminderSheet
        open={canRemind && sheet === 'remind' && sale !== undefined}
        subscriptionIds={sale ? [sale] : []}
        via="finance"
        onSent={() => {}}
        onClose={address.close}
      />
    </div>
  )
}

/** " in Lekki Pearl" after the totals: only mounted with Projects view (it reads the options). */
function ProjectWhere() {
  const project = useCurrentProject().project
  return project ? <> in {project.name}</> : null
}
