import type { ListDiaryInput } from '@vento/shared'
import { uuidParam } from '@vento/ui/lib/search-params'
import type { DiaryFeedFilter, DiarySearch } from './diary-search'

/** What a feed shows: its filters as the page holds them. */
export type FeedInput = {
  projectId?: string
  entityId?: string
  filter: DiaryFeedFilter
  page: number
  from?: string
  to?: string
}

/** The read behind a feed, the same for the route's loader and the page, so they share it. */
export const feedQueryInput = (input: FeedInput): ListDiaryInput => ({
  projectId: input.projectId,
  entityId: input.entityId,
  filter: input.filter,
  page: input.page,
  from: input.from,
  to: input.to,
})

/**
 * The Site diary page's feed from its address: the top bar's company and project (decisions
 * 0014 and 0030; the server intersects them with the viewer's scope) and the page's own filters.
 */
export function diaryPageFeed(
  search: Omit<DiarySearch, 'entry'> & { entity?: string; project?: string },
): FeedInput {
  return {
    projectId: uuidParam(search.project),
    entityId: uuidParam(search.entity),
    filter: search.filter ?? 'all',
    page: search.page ?? 1,
    from: search.from,
    to: search.to,
  }
}

export const diaryPageInput = (search: Parameters<typeof diaryPageFeed>[0]) =>
  feedQueryInput(diaryPageFeed(search))
