import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { TrialBalance } from '@vento/shared'
import { EmptyState } from '@vento/ui/components/empty-state'
import { PageHeader } from '@vento/ui/components/page-header'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { TeamPagination } from '@vento/ui/team/pagination'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { DownloadIcon, ScaleIcon } from 'lucide-react'
import { useMemo } from 'react'
import { LoadError } from '@/features/contacts/contacts-states'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { usePageTitle } from '@/features/shell/use-page-title'
import { client, orpc } from '@/lib/orpc'
import { can } from '@/lib/permissions'
import { BooksNotice } from '../books-notice'
import { useBooksExport } from '../use-books-export'
import { TbCards } from './tb-cards'
import { TbControls } from './tb-controls'
import { tbQuery } from './tb-queries'
import { TB_PAGE_SIZE, type TbSearch, tbInput } from './tb-search'
import { TbTable } from './tb-table'
import {
  balancedText,
  beforeBooksLine,
  closingTotalsLines,
  notLockedLine,
  openingLine,
  TB_COPY,
  tbDescription,
  tbGroups,
} from './tb-words'
import { useTbAddress } from './use-tb-address'

type Props = { entityId: string; search: TbSearch }

/**
 * Finance → Accounting → Trial balance (board Statements, trial balance tab): one company's
 * accounts as at a day, opening at the financial year's or month's start (or the books' first
 * day), the movement, and the closing. Debits equal credits, said at the foot.
 */
export function TbPage({ entityId, search }: Props) {
  usePageTitle(TB_COPY.title, { module: 'finance' })
  const phone = useMediaQuery(PHONE_QUERY)
  const address = useTbAddress()
  const queryClient = useQueryClient()
  const input = tbInput(entityId, search)
  const query = useQuery(tbQuery(input))
  const tb = query.data
  const groups = useMemo(() => (tb ? tbGroups(tb.items) : []), [tb])
  const effective = useEffectiveAccess()
  const canExport = can(effective.permissions, 'accounting', 'export')
  // Finance slice 6: the "isn't locked yet" line opens where the month is locked.
  const canClose = effective.features.has('finance.close')
  const exporter = useBooksExport({
    read: (i: typeof input) =>
      client.accounting.trialBalance.export({
        entityId: i.entityId,
        asAt: i.asAt,
        period: i.period,
        show: i.show,
      }),
    name: (i) => `trial-balance-as-at-${i.asAt}.csv`,
    done: TB_COPY.exported,
  })
  const unstarted = tb?.books.state === 'not_started' || tb?.books.state === 'sent'
  const settled = tb !== undefined && !query.isPlaceholderData
  // As at a day before the books begin: say when they begin, and no totals of nothing.
  const before = tb ? beforeBooksLine(tb) : null
  const notLocked = tb && !before ? notLockedLine(tb) : null

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={TB_COPY.title}
        description={
          <span className={tb ? undefined : 'invisible'}>{tb ? tbDescription(tb) : 'Loading'}</span>
        }
        actions={
          canExport &&
          tb &&
          !unstarted && (
            <Button
              variant="outline"
              onClick={() => exporter.mutate(input)}
              // The figures on screen are another day's until the new read lands.
              disabled={exporter.isPending || !settled}
              className="max-md:h-11"
            >
              <DownloadIcon aria-hidden />
              {TB_COPY.export}
            </Button>
          )
        }
      />
      {tb && (
        <BooksNotice
          books={tb.books}
          onSettled={() =>
            void queryClient.invalidateQueries({ queryKey: orpc.accounting.trialBalance.key() })
          }
        />
      )}
      {!unstarted && <TbControls search={search} address={address} />}
      {!unstarted && (
        <div
          aria-busy={query.isFetching || undefined}
          className={cn(
            'flex flex-col gap-3 transition-opacity duration-150',
            query.isPlaceholderData && query.isFetching && 'opacity-60',
          )}
        >
          {query.isError && !tb ? (
            <LoadError
              message={TB_COPY.loadError}
              onRetry={() => void query.refetch()}
              retrying={query.isFetching}
            />
          ) : !tb ? (
            <TbSkeleton />
          ) : (
            <>
              <div className="flex flex-col gap-0.5 text-[13px]">
                <p>{openingLine(tb)}</p>
                {before && <p className="text-muted-foreground">{before}</p>}
                {notLocked && (
                  <p className="flex flex-wrap items-center gap-x-1.5 text-muted-foreground">
                    <span>{notLocked}</span>
                    {canClose && (
                      <Link
                        to="/finance/accounting/month-locking"
                        search={{ entity: entityId }}
                        preload="intent"
                        className="inline-flex min-h-11 items-center rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-8"
                      >
                        {TB_COPY.openMonthLocking}
                      </Link>
                    )}
                  </p>
                )}
              </div>
              {tb.items.length === 0 ? (
                <EmptyState icon={ScaleIcon}>{TB_COPY.empty}</EmptyState>
              ) : phone ? (
                <TbCards tb={tb} groups={groups} />
              ) : (
                <TbTable tb={tb} groups={groups} />
              )}
              {!before && <TbFooter tb={tb} />}
              <TeamPagination
                page={search.page ?? 1}
                pageSize={TB_PAGE_SIZE}
                total={tb.total}
                onPage={address.page}
              />
            </>
          )}
        </div>
      )}
    </div>
  )
}

/** "Closing debit balances ₦X" over "Closing credit balances ₦X", then *Debits equal credits*. */
function TbFooter({ tb }: { tb: TrialBalance }) {
  const [debit, credit] = closingTotalsLines(tb.totals)
  return (
    <div
      role="status"
      className="flex flex-col items-start gap-2 rounded-lg border bg-card px-4 py-3 text-[13px] tabular-nums sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-5"
    >
      <p className="flex flex-col font-medium">
        <span className="whitespace-nowrap">{debit}</span>
        <span className="whitespace-nowrap">{credit}</span>
      </p>
      <StatusBadge tone={tb.balanced ? 'emerald' : 'rose'}>{balancedText(tb)}</StatusBadge>
    </div>
  )
}

/** The opening line, a class heading and account rows, and the foot, at their own heights. */
function TbSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-3">
      <Skeleton className="h-4 w-72 max-w-full" />
      <div className="divide-y overflow-hidden rounded-lg border bg-card">
        <div className="h-10 bg-muted/40" />
        {Array.from({ length: 7 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed placeholder rows
          <div key={i} className="flex items-start justify-between gap-4 px-5 py-3">
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-3.5 w-48 max-w-[40vw]" />
              <Skeleton className="h-3 w-32 max-w-[30vw]" />
            </div>
            <Skeleton className="h-3.5 w-32 shrink-0" />
          </div>
        ))}
      </div>
      <Skeleton className="h-[62px] w-full rounded-lg" />
    </div>
  )
}
