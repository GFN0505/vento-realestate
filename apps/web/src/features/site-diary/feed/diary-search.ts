import { dateParam, oneOf, pageParam, uuidParam } from '@vento/ui/lib/search-params'

/*
 * The Site diary page's address: `/diary?filter=delays&entry=<id>`. Hand-written, not zod: route
 * search validation runs in the entry bundle (bundle-check allows this one file). The company and
 * project come from the shell's `?entity` and `?project`.
 */

export const DIARY_FEED_FILTERS = ['delays', 'issues', 'mine'] as const
export type DiaryFeedFilter = 'all' | (typeof DIARY_FEED_FILTERS)[number]

export type DiarySearch = {
  /** All is the bare address. */
  filter?: (typeof DIARY_FEED_FILTERS)[number]
  from?: string
  to?: string
  page?: number
  /** An entry's sheet over the feed. */
  entry?: string
}

export function validateDiarySearch(search: Record<string, unknown>): DiarySearch {
  return {
    filter: oneOf(search.filter, DIARY_FEED_FILTERS),
    from: dateParam(search.from),
    to: dateParam(search.to),
    page: pageParam(search.page),
    entry: uuidParam(search.entry),
  }
}
