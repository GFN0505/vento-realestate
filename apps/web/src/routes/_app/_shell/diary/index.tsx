import { createFileRoute } from '@tanstack/react-router'
import { diaryPageInput } from '@/features/site-diary/feed/diary-page-input'
import { diaryListQuery } from '@/features/site-diary/feed/diary-queries'
import { validateDiarySearch } from '@/features/site-diary/feed/diary-search'
import { SiteDiaryPage } from '@/features/site-diary/feed/site-diary-page'

export const Route = createFileRoute('/_app/_shell/diary/')({
  staticData: { projectFilter: true },
  // The loader travels with the page's chunk, preloaded on hover.
  codeSplitGroupings: [['loader', 'component']],
  validateSearch: validateDiarySearch,
  // The entry's sheet isn't a dep: opening one never refetches the feed.
  loaderDeps: ({ search: { entry: _, ...deps } }) => deps,
  loader: ({ context: { queryClient }, deps }) => {
    // Not awaited: the skeleton shows at once; a failure shows Try again in place.
    void queryClient.prefetchQuery(diaryListQuery(diaryPageInput(deps)))
  },
  component: SiteDiaryPage,
})
