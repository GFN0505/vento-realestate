import { useQuery } from '@tanstack/react-query'
import { BETWEEN_COMPANIES_EMPTY, BETWEEN_COMPANIES_NOTE } from '@vento/shared'
import { EmptyState } from '@vento/ui/components/empty-state'
import { PageHeader } from '@vento/ui/components/page-header'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ArrowLeftRightIcon } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { LoadError } from '@/features/contacts/contacts-states'
import { useCurrentEntity } from '@/features/entity/use-current-entity'
import { usePageTitle } from '@/features/shell/use-page-title'
import { AS_AT_ID, AsAtField } from './between-as-at'
import { BetweenNotes } from './between-notes'
import { BetweenPairs } from './between-pairs'
import { betweenQuery } from './between-queries'
import { betweenRoute } from './between-route'
import { betweenInputOf } from './between-search'
import {
  BETWEEN_COPY,
  NOTHING_VISIBLE,
  nothingVisibleWithText,
  nothingWithText,
  pairsWithText,
} from './between-words'

/**
 * Finance → Accounting → Between companies (board Finance "Intercompany", summary only; plan §7):
 * for each pair of companies, what each one's own books say is owed between them as at a day,
 * and whether the two agree. Not consolidated. The top bar's company narrows it to its pairs.
 */
export function BetweenPage() {
  usePageTitle(BETWEEN_COPY.title, { module: 'finance' })
  const raw = betweenRoute.useSearch() as Record<string, unknown>
  const navigate = betweenRoute.useNavigate()
  const input = betweenInputOf(raw)
  const query = useQuery(betweenQuery(input))
  const company = useCurrentEntity()
  const data = query.data
  const nothing = data && data.pairs.length === 0 && data.untagged.length === 0
  const picked = input.entityId && company.entity ? company.entity.name : null
  // Show all companies leaves with its own line: focus goes to As at, the page's first control.
  const refocus = useRef(false)
  useEffect(() => {
    if (input.entityId || !refocus.current) return
    refocus.current = false
    document.getElementById(AS_AT_ID)?.focus()
  }, [input.entityId])
  return (
    <div className="flex flex-col gap-5">
      <PageHeader title={BETWEEN_COPY.title} description={BETWEEN_COMPANIES_NOTE} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <AsAtField
          value={input.asAt}
          onChange={(asAt) =>
            void navigate({
              search: (prev: Record<string, unknown>) => ({ ...prev, asAt }),
              replace: true,
            })
          }
        />
        {input.entityId && company.entity && (
          <p className="flex min-h-11 flex-wrap items-center gap-x-1.5 text-[13px] text-muted-foreground sm:min-h-10">
            {pairsWithText(company.entity.name)} ·
            <Button
              variant="link"
              onClick={() => {
                refocus.current = true
                company.select(null)
              }}
              className="h-auto p-0 text-[13px] max-sm:min-h-11"
            >
              {BETWEEN_COPY.showAll}
            </Button>
          </p>
        )}
      </div>
      <div
        aria-busy={query.isFetching || undefined}
        className={cn(
          'flex flex-col gap-5 transition-opacity duration-150',
          query.isPlaceholderData && query.isFetching && 'opacity-60',
        )}
      >
        {query.isError && !data ? (
          <LoadError
            message={BETWEEN_COPY.loadError}
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
          />
        ) : !data ? (
          <BetweenSkeleton />
        ) : (
          <>
            {nothing ? (
              <EmptyState icon={ArrowLeftRightIcon}>
                {emptyText(picked, data.hiddenPairs > 0)}
              </EmptyState>
            ) : (
              data.pairs.length > 0 && <BetweenPairs pairs={data.pairs} asAt={data.asAt} />
            )}
            <BetweenNotes data={data} />
          </>
        )}
      </div>
    </div>
  )
}

/** Nothing to list: said of the picked company, and only of what the viewer can see. */
function emptyText(picked: string | null, hidden: boolean): string {
  if (hidden) return picked ? nothingVisibleWithText(picked) : NOTHING_VISIBLE
  return picked ? nothingWithText(picked) : BETWEEN_COMPANIES_EMPTY
}

/** Three pairs at their own height: two lines and a badge each. */
function BetweenSkeleton() {
  return (
    <div aria-hidden className="divide-y rounded-lg border bg-card">
      {['a', 'b', 'c'].map((i) => (
        <div
          key={i}
          className="flex flex-col gap-2.5 px-4 py-3.5 sm:flex-row sm:justify-between sm:px-5"
        >
          <div className="flex flex-col gap-2">
            <Skeleton className="h-3.5 w-96 max-w-[70vw]" />
            <Skeleton className="h-3.5 w-80 max-w-[60vw]" />
          </div>
          <Skeleton className="h-6 w-20 rounded-full" />
        </div>
      ))}
    </div>
  )
}
