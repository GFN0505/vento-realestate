import { useQuery } from '@tanstack/react-query'
import { PageHeader } from '@vento/ui/components/page-header'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { LockIcon } from 'lucide-react'
import { lazy, Suspense, useEffect } from 'react'
import { LoadError } from '@/features/contacts/contacts-states'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { usePageTitle } from '@/features/shell/use-page-title'
import { canEditBooks } from '../accounting-nav'
import { CLOSE_IDS } from './close-focus'
import { closeOverviewQuery } from './close-queries'
import type { CloseSearch } from './close-search'
import { CLOSE_COPY } from './close-words'
import { LockManyDoor, loadLockMany } from './lock-many-door'
import { OverviewCompany } from './overview-row'
import {
  cardRank,
  headerWhyText,
  lockMonthLabel,
  OVERVIEW_COPY,
  overviewLine,
} from './overview-words'
import { useCloseAddress } from './use-close-address'
import { lockManyPlan } from './use-lock-many'
import { useOverviewLists } from './use-overview-lists'

const WHY_ID = 'close-lock-many-why'
// Rare (every company archived or out of reach), so it loads only when needed.
const NoCompanyCard = lazy(() =>
  import('@/features/shell/no-company-card').then((m) => ({ default: m.NoCompanyCard })),
)
const preload = () => void loadLockMany().catch(() => {})

/**
 * Month locking · All companies (plan §7): one card per company in scope with where its lock
 * stands and the month it would lock, each checklist read on its own; **Lock November** (Accounting
 * edit) opens Lock many over the page from the address (`?sheet=lock`), so Back closes it.
 */
export function CloseOverview({ search }: { search: CloseSearch }) {
  usePageTitle(CLOSE_COPY.title, { module: 'finance' })
  const address = useCloseAddress()
  const canEdit = canEditBooks(useEffectiveAccess())
  const query = useQuery(closeOverviewQuery())
  const overview = query.data
  const lists = useOverviewLists(overview?.rows)
  const plan = overview ? lockManyPlan(overview, lists) : null
  const lockable = overview?.rows.filter((r) => r.next) ?? []
  // Every lockable company's checklist failed: nothing to send until one is tried again.
  const allFailed =
    lockable.length > 0 && lockable.every((r) => lists.get(r.entityId)?.failed === true)
  const why = allFailed
    ? OVERVIEW_COPY.allFailed
    : overview
      ? headerWhyText(overview, lockable.length)
      : null
  // Lock many waits for every lockable company's list, so it sends only what was seen.
  const off = !plan || plan.lock.length === 0
  const line = overview ? overviewLine(overview) : null
  // A view-only person who follows a Lock link gets the page, and the address is tidied.
  const strip = !canEdit && search.sheet !== undefined
  const { clear } = address
  useEffect(() => {
    if (strip) clear()
  }, [strip, clear])
  const through = overview?.through ?? null
  const empty = overview !== undefined && overview.rows.length === 0
  const rows = overview
    ? [...overview.rows].sort(
        (a, b) =>
          cardRank(a, overview, lists.get(a.entityId)?.list?.open) -
          cardRank(b, overview, lists.get(b.entityId)?.list?.open),
      )
    : []
  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <PageHeader
        title={<span id={CLOSE_IDS.title}>{CLOSE_COPY.title}</span>}
        description={
          <span className="flex flex-col">
            <span className="font-medium text-foreground">{OVERVIEW_COPY.allCompanies}</span>
            <span className={line ? 'tabular-nums' : 'invisible'}>{line ?? 'Loading'}</span>
          </span>
        }
        actions={
          canEdit &&
          !empty &&
          (through ? (
            <Button
              id={CLOSE_IDS.lockMany}
              onClick={() => !off && address.open('lock')}
              onPointerEnter={preload}
              onFocus={preload}
              aria-disabled={off || undefined}
              aria-describedby={off && why ? WHY_ID : undefined}
              className="max-sm:h-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
            >
              <LockIcon aria-hidden />
              {lockMonthLabel(through)}
            </Button>
          ) : (
            // Its place, kept while the overview loads, so nothing below moves.
            !overview &&
            !query.isError && <Skeleton aria-hidden className="h-11 w-40 rounded-md sm:h-9" />
          ))
        }
      />
      {canEdit && why && (
        <p id={WHY_ID} className="-mt-2 text-[13px] text-muted-foreground">
          {why}
        </p>
      )}
      {query.isError && !overview ? (
        <LoadError
          message={OVERVIEW_COPY.loadError}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : !overview ? (
        <RowsSkeleton />
      ) : empty ? (
        <Suspense fallback={null}>
          <NoCompanyCard />
        </Suspense>
      ) : (
        <ul aria-label={OVERVIEW_COPY.companies} className="flex flex-col gap-2.5">
          {rows.map((row) => (
            <OverviewCompany
              key={row.entityId}
              row={row}
              overview={overview}
              state={lists.get(row.entityId)}
            />
          ))}
        </ul>
      )}
      {canEdit && overview && (
        <LockManyDoor
          overview={overview}
          lists={lists}
          open={search.sheet === 'lock'}
          onClose={address.close}
        />
      )}
    </div>
  )
}

/** Three cards at their final height: name, lock line, month, and on phones the badge. */
function RowsSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-2.5">
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="flex min-h-16 items-center gap-3 rounded-[12px] border bg-card px-4 py-3"
        >
          <Skeleton className="size-9 shrink-0 rounded-lg" />
          <div className="flex flex-1 flex-col gap-0.5">
            <Skeleton className="my-0.5 h-4 w-48 max-w-full" />
            <Skeleton className="my-0.5 h-3 w-32" />
            <Skeleton className="my-0.5 h-3 w-40" />
            <Skeleton className="mt-1 h-5 w-24 rounded-full sm:hidden" />
          </div>
          <Skeleton className="h-5 w-24 rounded-full max-sm:hidden" />
          <span className="size-4 shrink-0" />
        </div>
      ))}
    </div>
  )
}
