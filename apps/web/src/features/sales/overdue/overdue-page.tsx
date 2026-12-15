import { useQuery } from '@tanstack/react-query'
import type { OverdueRow } from '@vento/shared'
import { CheckIcon, ListChecksIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { ContactsSkeleton, LoadError } from '@/features/contacts/contacts-states'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { useCurrentProject } from '@/features/projects/filter/use-current-project'
import { usePageTitle } from '@/features/shell/use-page-title'
import { TeamPagination } from '@/features/team/team-pagination'
import { useOnline } from '@/lib/connection'
import { useOverlayHistory } from '@/lib/overlay-history'
import { can } from '@/lib/permissions'
import { PHONE_QUERY, useMediaQuery } from '@/lib/use-media-query'
import { cn } from '@/lib/utils'
import { LazyLogCallSheet, preloadLogCall } from './log-call-lazy'
import { OverdueCards } from './overdue-cards'
import { OVERDUE_PAGE_SIZE, overdueListInput, overdueListQuery } from './overdue-queries'
import { overdueRoute } from './overdue-route'
import { type OverdueSearch, validateOverdueSearch } from './overdue-search'
import { OverdueEmpty } from './overdue-states'
import { OverdueTable, type RowActions } from './overdue-table'
import { OverdueToolbar } from './overdue-toolbar'
import { currencyLine, OVERDUE_COPY, totalsLine } from './overdue-words'
import { SelectionBar } from './selection-bar'
import { LazySendReminderSheet } from './send-reminder-lazy'
import { useOverdueSelection } from './use-overdue-selection'
import { useRemindersOn } from './use-reminders-on'

type Shell = { entity?: string; project?: string }

/**
 * Sales → Overdue buyers (pattern: list, plan §6, row 134): who is behind, by how much and how
 * long, and when they were last contacted. **Log call** per row; pick buyers for **Send reminder**
 * (Sales edit). Follows the top bar's company and project; 25 a page.
 */
export function OverduePage() {
  usePageTitle(OVERDUE_COPY.title, { module: 'sales' })
  const perms = useEffectiveAccess().permissions
  const canLog = can(perms, 'sales', 'create')
  const canRemind = can(perms, 'sales', 'edit')
  const online = useOnline()
  const phone = useMediaQuery(PHONE_QUERY)
  const project = useCurrentProject().project
  const remindersOn = useRemindersOn()
  const raw = overdueRoute.useSearch() as Record<string, unknown> & Shell
  const { sheet, sale, ...search } = validateOverdueSearch(raw)
  const navigate = overdueRoute.useNavigate()
  const overlay = useOverlayHistory()
  const selection = useOverdueSelection()
  const [selecting, setSelecting] = useState(false)
  const list = useQuery(
    overdueListQuery(overdueListInput({ ...search, entity: raw.entity, project: raw.project })),
  )
  const data = list.data

  const go = (patch: Partial<OverdueSearch>, replace = false) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace })
  const filter = (patch: Partial<OverdueSearch>) => {
    selection.clear()
    void go({ ...patch, page: undefined }, true)
  }
  const closeSheet = () => overlay.close(() => void go({ sheet: undefined, sale: undefined }, true))
  const filtered = Boolean(search.q || search.bucket || search.segment)
  const pastEnd = data !== undefined && data.items.length === 0 && data.total > 0
  useEffect(() => {
    if (pastEnd && search.page)
      void navigate({ search: (prev) => ({ ...prev, page: undefined }), replace: true })
  }, [pastEnd, search.page, navigate])
  const where = project ? ` in ${project.name}` : ''
  const perCurrency = data ? currencyLine(data.totals) : null
  const calling = sheet === 'log-call' ? data?.items.find((r) => r.subscriptionId === sale) : null
  const actions: RowActions = {
    onLogCall: canLog
      ? (row: OverdueRow) => overlay.opened(go({ sheet: 'log-call', sale: row.subscriptionId }))
      : null,
    selection: canRemind ? selection : null,
    online,
  }

  return (
    <div className={cn('flex flex-col gap-5', selection.size > 0 && 'pb-24 md:pb-0')}>
      <PageHeader
        title={OVERDUE_COPY.title}
        description={
          data ? (
            <span className="flex flex-col">
              <span className="tabular-nums">{`${totalsLine(data.totals)}${where}`}</span>
              {perCurrency && <span className="text-xs tabular-nums">{perCurrency}</span>}
            </span>
          ) : (
            <span className="invisible">Loading</span>
          )
        }
        actions={
          canRemind &&
          phone &&
          data &&
          data.items.length > 0 && (
            <Button
              variant="outline"
              aria-pressed={selecting}
              onClick={() => setSelecting((on) => !on)}
              className="h-11"
            >
              {selecting ? <CheckIcon aria-hidden /> : <ListChecksIcon aria-hidden />}
              {selecting ? OVERDUE_COPY.done : OVERDUE_COPY.select}
            </Button>
          )
        }
      />
      <OverdueToolbar search={search} update={filter} />
      <div
        aria-busy={list.isFetching || undefined}
        onPointerEnter={canLog ? preloadLogCall : undefined}
        className={cn(
          'flex flex-col gap-4 transition-opacity duration-150',
          list.isPlaceholderData && list.isFetching && 'opacity-60',
        )}
      >
        {list.isError && !data ? (
          <LoadError
            message={OVERDUE_COPY.loadError}
            onRetry={() => void list.refetch()}
            retrying={list.isFetching}
          />
        ) : !data || pastEnd ? (
          <ContactsSkeleton phone={phone} />
        ) : data.items.length === 0 ? (
          <OverdueEmpty
            filtered={filtered}
            onClear={() => filter({ q: undefined, bucket: undefined, segment: undefined })}
          />
        ) : phone ? (
          <OverdueCards rows={data.items} actions={actions} selecting={selecting} />
        ) : (
          <OverdueTable rows={data.items} actions={actions} />
        )}
        {data && (
          <TeamPagination
            page={search.page ?? 1}
            pageSize={OVERDUE_PAGE_SIZE}
            total={data.total}
            onPage={(page) => void go({ page: page > 1 ? page : undefined })}
          />
        )}
      </div>
      {canRemind && (
        <SelectionBar
          selection={selection}
          online={online}
          onSend={() => overlay.opened(go({ sheet: 'remind' }))}
        />
      )}
      <LazyLogCallSheet
        open={canLog && sheet === 'log-call' && calling != null}
        sale={
          calling
            ? {
                subscriptionId: calling.subscriptionId,
                buyerName: calling.buyer.name,
                unitNumber: calling.unit.number,
              }
            : null
        }
        remindersOn={remindersOn}
        onClose={closeSheet}
      />
      <LazySendReminderSheet
        open={canRemind && sheet === 'remind'}
        subscriptionIds={selection.ids}
        onSent={() => {
          selection.clear()
          setSelecting(false)
        }}
        onClose={closeSheet}
      />
    </div>
  )
}
