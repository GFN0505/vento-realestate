import { useQuery } from '@tanstack/react-query'
import { Link, useSearch } from '@tanstack/react-router'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { cn } from '@/lib/utils'
import { toReviewQuery } from '../applications/applications-queries'

const tab =
  '-mb-px inline-flex h-11 items-center gap-1.5 border-b-2 px-2.5 font-semibold text-[13px] tabular-nums outline-hidden transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring'
const on = 'border-primary text-foreground'
const off = 'border-transparent text-muted-foreground hover:text-foreground'

/**
 * Buyers · Applications (Sales slice 4 plan §8), under the page's title on both pages. Links, so
 * Back works; the company and project ride along. Only with `sales.applications`: without it
 * Buyers has no second tab and the strip isn't drawn. The count is what waits for review.
 */
export function BuyersTabs({ current }: { current: 'buyers' | 'applications' }) {
  const available = useEffectiveAccess().features.has('sales.applications')
  const shell = useSearch({
    from: '/_app/_shell',
    select: (s) => ({ entity: s.entity, project: s.project }),
  })
  const count = useQuery({ ...toReviewQuery(shell.entity), enabled: available }).data?.toReview
  if (!available) return null
  return (
    <nav aria-label="Buyers and applications">
      <ul className="flex gap-1 border-b">
        <li>
          <Link
            to="/sales/buyers"
            search={{ entity: shell.entity, project: shell.project }}
            preload="intent"
            aria-current={current === 'buyers' ? 'page' : undefined}
            className={cn(tab, current === 'buyers' ? on : off)}
          >
            Buyers
          </Link>
        </li>
        <li>
          <Link
            to="/sales/applications/{-$applicationId}"
            params={{ applicationId: undefined }}
            search={{ entity: shell.entity, project: shell.project }}
            preload="intent"
            aria-current={current === 'applications' ? 'page' : undefined}
            className={cn(tab, current === 'applications' ? on : off)}
          >
            Applications
            {count ? (
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full border border-status-amber-border bg-status-amber-bg px-1.5 font-semibold text-[11px] text-status-amber-fg">
                {count}
                <span className="sr-only"> to review</span>
              </span>
            ) : null}
          </Link>
        </li>
      </ul>
    </nav>
  )
}
