import { useInfiniteQuery } from '@tanstack/react-query'
import {
  RESCHEDULE_WORDS,
  type SubscriptionActivityEvent,
  type SubscriptionDetail,
} from '@vento/shared'
import { Button } from '@vento/ui/ui/button'
import { RotateCcwIcon } from 'lucide-react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { ActivityCard, type ActivityLine } from '@/features/sales/activity-card'
import { useActivityLanding } from '@/features/sales/use-activity-landing'
import { orpc } from '@/lib/orpc'
import { can } from '@/lib/permissions'
import { activityLine, askAgainRequestId, visibleEvents } from './subscription-activity-words'
import { useAskAgain } from './use-ask-again'

export const SUBSCRIPTION_ACTIVITY_PAGE_SIZE = 10

export function subscriptionActivityQuery(id: string) {
  return orpc.sales.subscriptions.activity.infiniteOptions({
    input: (page: number) => ({ id, page, pageSize: SUBSCRIPTION_ACTIVITY_PAGE_SIZE }),
    initialPageParam: 1,
    getNextPageParam: (last) =>
      last.page * last.pageSize < last.total ? last.page + 1 : undefined,
    staleTime: 30_000,
    retry: 1,
  })
}

/**
 * The sale's Activity (board SubscriptionDetail, Sales slice 8 plan §6): everyone who can view
 * the sale (owner's decision, 20 Dec 2026). Ten, then **Show more**; a reschedule reads in the
 * spec's words, and the newest expired request offers **Ask again** to those who may reschedule.
 */
export function SubscriptionActivity({ s }: { s: SubscriptionDetail }) {
  const access = useEffectiveAccess()
  if (!can(access.permissions, 'sales', 'view')) return null
  return <Loaded s={s} />
}

function Loaded({ s }: { s: SubscriptionDetail }) {
  const query = useInfiniteQuery(subscriptionActivityQuery(s.id))
  const askAgain = useAskAgain()
  const pages = query.data?.pages
  const data = pages && { items: visibleEvents(pages), total: pages.at(-1)?.total ?? 0 }
  // An Ask link (`?activity=1`) lands on this section once it has loaded (Ask brick 2).
  useActivityLanding('subscription-activity', data !== undefined || query.isError)
  // `can.reschedule`: Sales edit on the sale, `finance` on, active, nothing waiting.
  const again = s.can.reschedule && data ? askAgainRequestId(data.items) : null
  const lineOf = (e: SubscriptionActivityEvent): ActivityLine => ({
    ...activityLine(e),
    action: again && e.approval?.requestId === again && (
      <Button
        variant="outline"
        size="sm"
        onClick={() => askAgain(again)}
        className="w-fit max-md:h-11"
      >
        <RotateCcwIcon aria-hidden />
        {RESCHEDULE_WORDS.buttons.askAgain}
      </Button>
    ),
  })
  return (
    <ActivityCard
      id="subscription-activity"
      query={{ data, isError: query.isError, refetch: query.refetch }}
      more={{
        onMore: () => void query.fetchNextPage(),
        loading: query.isFetchingNextPage,
        failed: query.isFetchNextPageError,
        hasMore: query.hasNextPage,
      }}
      lineOf={lineOf}
      currency={s.currency}
    />
  )
}
