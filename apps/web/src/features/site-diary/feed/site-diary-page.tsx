import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { PageHeader } from '@vento/ui/components/page-header'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { useCurrentEntity } from '@/features/entity/use-current-entity'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { usePageTitle } from '@/features/shell/use-page-title'
import { useOverlayHistory } from '@/lib/overlay-history'
import { can } from '@/lib/permissions'
import { AddEntryLink } from './add-entry-link'
import { canAddDiary } from './diary-access'
import { DiaryFeed } from './diary-feed'
import { diaryPageFeed, feedQueryInput } from './diary-page-input'
import { diaryListQuery } from './diary-queries'
import type { DiarySearch } from './diary-search'
import { LazyEntrySheet } from './entry-sheet-lazy'
import { DIARY_COPY, feedSummary } from './feed-words'

const route = getRouteApi('/_app/_shell/diary/')

/**
 * Site diary (list archetype from the ProjectDetail feed): every entry across the viewer's
 * projects, newest day first, following the top bar's company and project. Entries open in a
 * sheet over the feed (`?entry=`), so Back closes them.
 */
export function SiteDiaryPage() {
  usePageTitle(DIARY_COPY.title, { module: 'projects' })
  const access = useEffectiveAccess()
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const overlay = useOverlayHistory()
  const entity = useCurrentEntity()
  const feed = diaryPageFeed(search)
  const data = useQuery(diaryListQuery(feedQueryInput(feed))).data
  const canAdd = canAddDiary(access)
  const scoped = entity.entity && !entity.locked ? entity.entity : null

  const go = (patch: Partial<DiarySearch>, replace = false) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace })

  return (
    <div className="flex flex-col gap-5 pb-20 md:pb-0">
      <PageHeader
        title={DIARY_COPY.title}
        description={
          data ? (
            feedSummary(data.total, feed.filter)
          ) : (
            <Skeleton aria-hidden className="inline-block h-3.5 w-32 align-middle" />
          )
        }
        actions={canAdd && <AddEntryLink />}
        className={canAdd ? '[&>div:last-child]:max-md:hidden' : undefined}
      />
      {scoped && (
        <p className="-mt-1 flex flex-wrap items-center gap-x-2 text-[13px] text-muted-foreground">
          <span>
            Entries in <span className="font-medium text-foreground">{scoped.name}</span>
          </span>
          <button
            type="button"
            onClick={() => entity.select(null)}
            className="rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:py-2"
          >
            Show all companies
          </button>
        </p>
      )}
      <DiaryFeed
        input={feed}
        onFilter={(filter) =>
          void go({ filter: filter === 'all' ? undefined : filter, page: undefined }, true)
        }
        onPage={(page) => void go({ page: page > 1 ? page : undefined })}
        onOpen={(entry) => overlay.opened(go({ entry }))}
        add={canAdd ? { projectId: feed.projectId } : null}
        showProject={!feed.projectId}
      />
      {canAdd && (
        <div className="fixed inset-x-0 bottom-(--tabbar-height) z-30 px-4 pb-2 md:hidden">
          <AddEntryLink className="h-11 w-full shadow-lg" />
        </div>
      )}
      <LazyEntrySheet
        entryId={search.entry}
        onClose={() => overlay.close(() => void go({ entry: undefined }, true))}
        showProject
        canResolve={can(access.permissions, 'projects', 'edit')}
      />
    </div>
  )
}
