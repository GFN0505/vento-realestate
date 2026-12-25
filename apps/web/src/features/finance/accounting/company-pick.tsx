import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { EmptyState } from '@vento/ui/components/empty-state'
import { PageHeader } from '@vento/ui/components/page-header'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { uuidParam } from '@vento/ui/lib/search-params'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { Building2Icon, ChevronRightIcon } from 'lucide-react'
import { LoadError } from '@/features/contacts/contacts-states'
import { useCurrentEntity } from '@/features/entity/use-current-entity'
import { booksListQuery } from './books/books-queries'
import { BOOKS_COPY, booksBadge, booksLine } from './books/books-words'
import { ChartReadyNote } from './chart/chart-notes'

/*
 * "Pick a company" (Finance slice 4 plan §7, Q3): the books are kept per company, so with All
 * companies the ledger's views (Journals, and in PR 4 the account ledger and trial balance), and
 * Books settings, show one card per company in scope with where its books stand. A card opens the
 * same page for that company (`?entity=`), as the top bar's switcher would. A member with one
 * company never sees it.
 */

/** The company a per-company page is for: the address's, or a member's only one. */
export function useAccountingCompany(entity: unknown): string | undefined {
  const picked = uuidParam(entity)
  const current = useCurrentEntity()
  return picked ?? (current.locked ? current.entity?.id : undefined)
}

type Props = {
  title: string
  /** "Pick a company to see its journals." */
  description: string
}

export function CompanyPick({ title, description }: Props) {
  const list = useQuery(booksListQuery())
  const rows = list.data?.items
  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <PageHeader title={title} description={description} />
      <ChartReadyNote answered={rows !== undefined} />
      {list.isError && !rows ? (
        <LoadError
          message={BOOKS_COPY.listError}
          onRetry={() => void list.refetch()}
          retrying={list.isFetching}
        />
      ) : !rows ? (
        <CardsSkeleton />
      ) : rows.length === 0 ? (
        <EmptyState icon={Building2Icon}>{BOOKS_COPY.noCompanies}</EmptyState>
      ) : (
        <ul aria-label="Companies" className="flex flex-col gap-2.5">
          {rows.map((b) => {
            const badge = booksBadge(b)
            return (
              <li key={b.entityId}>
                <Link
                  to="."
                  search={(prev: Record<string, unknown>) => ({ ...prev, entity: b.entityId })}
                  preload="intent"
                  className="flex min-h-16 items-center gap-3 rounded-[12px] border bg-card px-4 py-3 outline-hidden transition-colors hover:bg-muted/50 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring active:bg-muted"
                >
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                    <Building2Icon aria-hidden className="size-4" />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate font-semibold text-sm">{b.companyName}</span>
                    <span className="text-muted-foreground text-xs tabular-nums">
                      {booksLine(b)}
                    </span>
                    {/* Phones: the state under the name, so a long name keeps its room. */}
                    <StatusBadge tone={badge.tone} className="mt-1 w-fit sm:hidden">
                      {badge.label}
                    </StatusBadge>
                  </span>
                  <StatusBadge tone={badge.tone} className="shrink-0 max-sm:hidden">
                    {badge.label}
                  </StatusBadge>
                  <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

function CardsSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-2.5">
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="flex min-h-16 items-center gap-3 rounded-[12px] border bg-card px-4"
        >
          <Skeleton className="size-9 rounded-lg" />
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="h-4 w-48 max-w-full" />
            <Skeleton className="h-3 w-32" />
          </div>
          <Skeleton className="h-5 w-24 rounded-full max-sm:hidden" />
        </div>
      ))}
    </div>
  )
}
