import { useQuery, useQueryClient } from '@tanstack/react-query'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { todayInLagos } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
import { TeamPagination } from '@/features/team/team-pagination'
import { type FeedInput, feedQueryInput } from './diary-page-input'
import { DIARY_PAGE_SIZE, diaryListQuery, listLinkEnd } from './diary-queries'
import type { DiaryFeedFilter } from './diary-search'
import { preloadEntrySheet } from './entry-sheet-lazy'
import { FeedItem } from './feed-item'
import { FeedSkeleton } from './feed-skeleton'
import { FeedEmpty, FeedError } from './feed-states'
import { DIARY_FILTER_CHIPS, dayHeading, groupByDay } from './feed-words'
import { useRelink } from './use-relink'

type Props = {
  input: FeedInput
  onFilter: (filter: DiaryFeedFilter) => void
  onPage: (page: number) => void
  onOpen: (entryId: string) => void
  /** null: the viewer can't add entries (no Add diary entry in the empty state). */
  add: { projectId?: string } | null
  /** Across projects, each entry names its project. */
  showProject: boolean
}

/**
 * The site diary feed (board ProjectDetail, Site diary), on a project's tab and on the Site
 * diary page: All · Delays · Issues · Mine, then entries grouped by the day they're for, newest
 * first, 20 a page from the server.
 */
export function DiaryFeed({ input, onFilter, onPage, onOpen, add, showProject }: Props) {
  const queryClient = useQueryClient()
  const query = diaryListQuery(feedQueryInput(input))
  const list = useQuery(query)
  const data = list.data
  const today = todayInLagos()
  const relink = useRelink(listLinkEnd(data), () => {
    void queryClient.invalidateQueries({ queryKey: query.queryKey })
  })

  return (
    <div className="flex flex-col gap-4">
      <FilterChips
        label="Show"
        chips={DIARY_FILTER_CHIPS}
        value={input.filter}
        onChange={onFilter}
        className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0"
      />
      <div
        aria-busy={list.isFetching || undefined}
        className={cn(
          'flex flex-col gap-5 transition-opacity duration-150',
          list.isPlaceholderData && list.isFetching && 'opacity-60',
        )}
      >
        {list.isError && !data ? (
          <FeedError onRetry={() => void list.refetch()} retrying={list.isFetching} />
        ) : !data ? (
          <FeedSkeleton />
        ) : data.items.length === 0 ? (
          <FeedEmpty
            filter={input.filter}
            onClear={() => onFilter('all')}
            add={add}
            project={Boolean(input.projectId)}
          />
        ) : (
          groupByDay(data.items).map((group) => (
            <section
              key={group.day}
              aria-label={dayHeading(group.day, today)}
              className="flex flex-col gap-2.5"
            >
              <h2 className="font-semibold text-muted-foreground text-xs uppercase tracking-wide">
                {dayHeading(group.day, today)}
              </h2>
              {group.rows.map((row) => (
                <FeedItem
                  key={row.id}
                  row={row}
                  showProject={showProject}
                  onOpen={onOpen}
                  onIntent={preloadEntrySheet}
                  onLinkExpired={relink}
                />
              ))}
            </section>
          ))
        )}
        {data && (
          <TeamPagination
            page={input.page}
            pageSize={DIARY_PAGE_SIZE}
            total={data.total}
            onPage={onPage}
          />
        )}
      </div>
    </div>
  )
}
