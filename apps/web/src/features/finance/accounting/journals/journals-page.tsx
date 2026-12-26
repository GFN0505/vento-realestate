import { useQuery, useQueryClient } from '@tanstack/react-query'
import { JOURNALS_ORDER_NOTE } from '@vento/shared'
import { PageHeader } from '@vento/ui/components/page-header'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { TeamPagination } from '@vento/ui/team/pagination'
import { Button } from '@vento/ui/ui/button'
import { PlusIcon } from 'lucide-react'
import { useCallback, useEffect } from 'react'
import { LoadError } from '@/features/contacts/contacts-states'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { usePageTitle } from '@/features/shell/use-page-title'
import { canDraftJournals } from '../accounting-nav'
import { BooksNotice } from '../books-notice'
import { ChartReadyNote } from '../chart/chart-notes'
import { DraftsView } from './drafts-view'
import { loadJournalSheet, NEW_JOURNAL_ID } from './journal-sheet-door'
import { JournalsCards } from './journals-cards'
import { Empty, SearchHint } from './journals-empty'
import {
  draftCountsQuery,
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
import {
  rememberList,
  useFreeWords,
  useJournalSheetAddress,
  useJournalsAddress,
} from './use-journals-address'

type Props = { entityId: string; search: JournalsSearch & { entity?: string } }

/**
 * Finance → Accounting → Journals (board Finance "Ledger & journals", list archetype): one
 * company's entries, newest first by entry date or by JE number, 50 a page. Search by a JE, RCT,
 * GRN or SUB number; source chips with their counts; a period. Rows open the entry. Slice 5:
 * **New journal**, and the Drafts and Waiting for approval chips, whose rows open the sheet.
 */
export function JournalsPage({ entityId, search }: Props) {
  usePageTitle(JOURNALS_COPY.title, { module: 'finance' })
  const phone = useMediaQuery(PHONE_QUERY)
  const address = useJournalsAddress()
  const sheet = useJournalSheetAddress()
  const queryClient = useQueryClient()
  const list = useQuery(journalsListQuery(journalsListInput(entityId, search)))
  const drafts = useQuery(draftCountsQuery(entityId)).data?.counts
  const canDraft = canDraftJournals(useEffectiveAccess())
  const data = list.data
  const pastEnd = data !== undefined && data.items.length === 0 && data.total > 0
  useEffect(() => {
    if (pastEnd && search.page && !search.drafts) address.correctPage(1)
  }, [pastEnd, search.page, search.drafts, address])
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
        actions={
          canDraft &&
          data &&
          !unstarted && (
            <Button
              id={NEW_JOURNAL_ID}
              onClick={() => sheet.open('new')}
              onPointerEnter={() => void loadJournalSheet().catch(() => {})}
              onPointerDown={() => void loadJournalSheet().catch(() => {})}
              onFocus={() => void loadJournalSheet().catch(() => {})}
              className="max-md:h-11"
            >
              <PlusIcon aria-hidden />
              {JOURNALS_COPY.newJournal}
            </Button>
          )
        }
      />
      <ChartReadyNote answered={data !== undefined} />
      {data && <BooksNotice books={data.books} onSettled={refresh} />}
      {!unstarted && (
        <JournalsToolbar
          search={search}
          data={data}
          drafts={drafts}
          address={address}
          query={words.query}
        />
      )}
      {search.drafts && !unstarted ? (
        <DraftsView
          entityId={entityId}
          status={search.drafts}
          page={search.page ?? 1}
          phone={phone}
          canDraft={canDraft}
          address={address}
          onOpen={sheet.open}
        />
      ) : (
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
      )}
    </div>
  )
}
