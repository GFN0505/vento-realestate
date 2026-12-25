import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { EmptyState } from '@vento/ui/components/empty-state'
import { PageHeader } from '@vento/ui/components/page-header'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ChevronLeftIcon, ScaleIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { LoadError } from '@/features/contacts/contacts-states'
import { useCurrentEntity } from '@/features/entity/use-current-entity'
import { usePageTitle } from '@/features/shell/use-page-title'
import { booksQuery, openingsQuery } from '../books-queries'
import { openingRoute } from '../books-route'
import { OPENING_COPY } from '../opening-words'
import { OpeningEditor } from './opening-editor'
import { validateOpeningSearch } from './opening-search'

/**
 * Finance → Accounting → Books settings → Opening balances (`pattern`: detail archetype, plan §8,
 * SCREENS row 175): one company's opening round, its worked-out lines and its typed lines, sent for
 * approval from the sticky foot.
 */
export function OpeningPage() {
  usePageTitle(OPENING_COPY.title, { module: 'finance' })
  const search = validateOpeningSearch(openingRoute.useSearch() as Record<string, unknown>)
  const current = useCurrentEntity()
  const entityId = search.entity ?? (current.locked ? current.entity?.id : undefined)
  if (!entityId) {
    return (
      <Frame entityId={undefined}>
        <PageHeader title={OPENING_COPY.title} />
        <EmptyState icon={ScaleIcon}>{OPENING_COPY.pickCompany}</EmptyState>
      </Frame>
    )
  }
  return <Loaded key={entityId} entityId={entityId} search={search} />
}

function Loaded({
  entityId,
  search,
}: {
  entityId: string
  search: ReturnType<typeof validateOpeningSearch>
}) {
  const round = useQuery(openingsQuery(entityId))
  const books = useQuery(booksQuery(entityId))
  const r = round.data
  const company = books.data?.companyName
  if ((round.isError && !r) || (books.isError && !books.data)) {
    return (
      <Frame entityId={entityId}>
        <PageHeader title={OPENING_COPY.title} />
        <LoadError
          message={OPENING_COPY.loadError}
          onRetry={() => {
            void round.refetch()
            void books.refetch()
          }}
          retrying={round.isFetching || books.isFetching}
        />
      </Frame>
    )
  }
  if (!r || !company) {
    return (
      <Frame entityId={entityId}>
        <OpeningSkeleton />
      </Frame>
    )
  }
  return (
    <Frame entityId={entityId}>
      <OpeningEditor r={r} companyName={company} search={search} />
    </Frame>
  )
}

function Frame({ entityId, children }: { entityId: string | undefined; children: ReactNode }) {
  return (
    <div className="flex max-w-5xl flex-col gap-5">
      <Link
        to="/finance/accounting/books"
        search={{ entity: entityId }}
        preload="intent"
        className="-mb-2 inline-flex w-fit items-center gap-1 rounded-sm font-medium text-muted-foreground text-sm outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11"
      >
        <ChevronLeftIcon aria-hidden className="size-4" />
        Books settings
      </Link>
      {children}
    </div>
  )
}

/** The header, the worked-out card and the lines card in their final shape. */
function OpeningSkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-7 w-72 max-w-full" />
        <Skeleton className="h-4 w-48" />
      </div>
      {[4, 6].map((n) => (
        <div key={n} className="overflow-hidden rounded-[12px] border bg-card">
          <div className="border-b bg-muted/40 px-5 py-3">
            <Skeleton className="h-4 w-52" />
          </div>
          <div className="divide-y">
            {Array.from({ length: n }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have no identity.
              <div key={i} className="flex items-center gap-4 px-5 py-3.5">
                <Skeleton className="h-4 w-12" />
                <Skeleton className="h-4 max-w-64 flex-1" />
                <Skeleton className="h-4 w-28" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
