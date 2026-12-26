import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  JOURNALS_EMPTY,
  JOURNALS_FILTERED_EMPTY,
  JOURNALS_ORDER_NOTE,
  JOURNALS_SEARCH_HINT,
  type JournalList,
} from '@vento/shared'
import { EmptyState } from '@vento/ui/components/empty-state'
import { PageHeader } from '@vento/ui/components/page-header'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { TeamPagination } from '@vento/ui/team/pagination'
import { Button } from '@vento/ui/ui/button'
import { BookOpenTextIcon, SearchXIcon } from 'lucide-react'
import { useCallback, useEffect } from 'react'
import { LoadError } from '@/features/contacts/contacts-states'
import { usePageTitle } from '@/features/shell/use-page-title'
import { BooksNotice } from '../books-notice'
import { ChartReadyNote } from '../chart/chart-notes'
import { JournalsCards } from './journals-cards'
import {
  JOURNALS_PAGE_SIZE,
  journalsKey,
  journalsListInput,
  journalsListQuery,
} from './journals-queries'
import { isFiltered, type JournalsSearch } from './journals-search'
import { JournalsSkeleton } from './journals-skeleton'
import { JournalsTable } from './journals-table'
import { JournalsToolbar } from './journals-toolbar'
import { JOURNALS_COPY } from './journals-words'
import { rememberList, useFreeWords, useJournalsAddress } from './use-journals-address'

type Props = { entityId: string; search: JournalsSearch & { entity?: string } }

/**
 * Finance → Accounting → Journals (board Finance "Ledger & journals", list archetype): one
 * company's entries, newest first by entry date or by JE number, 50 a page. Search by a JE, RCT,
 * GRN or SUB number; source chips with their counts; a period. Rows open the entry.
 */
export function JournalsPage({ entityId, search }: Props) {
  usePageTitle(JOURNALS_COPY.title, { module: 'finance' })
  const phone = useMediaQuery(PHONE_QUERY)
  const address = useJournalsAddress()
  const queryClient = useQueryClient()
  const list = useQuery(journalsListQuery(journalsListInput(entityId, search)))
  const data = list.data
  const pastEnd = data !== undefined && data.items.length === 0 && data.total > 0
  useEffect(() => {
    if (pastEnd && search.page) address.correctPage(1)
  }, [pastEnd, search.page, address])
  useEffect(() => rememberList(search), [search])
  const refresh = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: journalsKey() }),
    [queryClient],
  )
  const unstarted = data?.books.state === 'not_started' || data?.books.state === 'sent'
  const words = useFreeWords(search, address)
  // Nothing under the notice until something has posted: no "No entries yet", no pages.
  const quiet =
    data !== undefined &&
    data.total === 0 &&
    !isFiltered(search) &&
    (unstarted || data.books.state === 'posting')

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={JOURNALS_COPY.title}
        description={
          data ? (
            <span>
              {data.books.companyName} · {JOURNALS_ORDER_NOTE}
            </span>
          ) : (
            <span className="invisible">Loading</span>
          )
        }
      />
      <ChartReadyNote answered={data !== undefined} />
      {data && <BooksNotice books={data.books} onSettled={refresh} />}
      {!unstarted && (
        <JournalsToolbar search={search} data={data} address={address} query={words.query} />
      )}
      <div
        aria-busy={list.isFetching || undefined}
        className={cn(
          'flex flex-col gap-4 transition-opacity duration-150',
          list.isPlaceholderData && list.isFetching && 'opacity-60',
        )}
      >
        {words.free ? (
          <SearchHint onClear={words.clear} />
        ) : list.isError && !data ? (
          <LoadError
            message={JOURNALS_COPY.loadError}
            onRetry={() => void list.refetch()}
            retrying={list.isFetching}
          />
        ) : !data || pastEnd ? (
          <JournalsSkeleton phone={phone} />
        ) : quiet ? null : data.items.length === 0 ? (
          <Empty data={data} search={search} onClear={words.clear} />
        ) : phone ? (
          <JournalsCards rows={data.items} />
        ) : (
          <JournalsTable rows={data.items} />
        )}
        {data && !words.free && (
          <TeamPagination
            page={search.page ?? 1}
            pageSize={JOURNALS_PAGE_SIZE}
            total={data.total}
            onPage={address.page}
          />
        )}
      </div>
    </div>
  )
}

function SearchHint({ onClear }: { onClear: () => void }) {
  return (
    <EmptyState icon={SearchXIcon} action={<ClearButton onClear={onClear} />}>
      <span role="status">{JOURNALS_SEARCH_HINT}</span>
    </EmptyState>
  )
}

function ClearButton({ onClear }: { onClear: () => void }) {
  return (
    <Button variant="outline" onClick={onClear} className="max-md:h-11">
      {JOURNALS_COPY.clearFilters}
    </Button>
  )
}

/** No entries yet; none in these filters; or a search that isn't a reference. */
function Empty({
  data,
  search,
  onClear,
}: {
  data: JournalList
  search: JournalsSearch
  onClear: () => void
}) {
  if (!isFiltered(search)) {
    return <EmptyState icon={BookOpenTextIcon}>{JOURNALS_EMPTY}</EmptyState>
  }
  return (
    <EmptyState icon={SearchXIcon} action={<ClearButton onClear={onClear} />}>
      <span role="status">
        {data.notAReference ? JOURNALS_SEARCH_HINT : `${JOURNALS_FILTERED_EMPTY}.`}
      </span>
    </EmptyState>
  )
}
