import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { ProjectDetail } from '@vento/shared'
import { apiErrorMessage } from '@vento/ui/lib/api-errors'
import { errorReason, isNotFound } from '@vento/ui/lib/error-data'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ArrowLeftIcon } from 'lucide-react'
import { useId } from 'react'
import { TeamPagination } from '@/features/team/team-pagination'
import { importRowsQuery, PREVIEW_PAGE_SIZE } from './import-queries'
import { REVIEW_COPY } from './import-words'
import { PreviewCards, PreviewTable } from './preview-rows'

type Props = {
  project: ProjectDetail
  /** The approval request the import waits on: the way back. */
  requestId: string
  jobId: string
  page: number
  onPage: (page: number) => void
}

const box = 'rounded-lg border bg-muted/40 px-4 py-3 text-sm'

/**
 * A waiting import's rows, read-only, for whoever decides it and its maker (decision 0038;
 * `?review=<request>&job=<import>` from the request's **See the rows**). They read as the
 * preview did, without the fixes. Once the import isn't waiting, the server refuses the rows and
 * the page says so.
 */
export function ImportReview({ project, requestId, jobId, page, onPage }: Props) {
  const id = useId()
  const phone = useMediaQuery(PHONE_QUERY)
  const rows = useQuery(importRowsQuery(jobId, false, page))

  const back = (
    <Link
      to="/approvals"
      search={{ id: requestId }}
      className="inline-flex w-fit items-center gap-1 rounded-sm font-semibold text-muted-foreground text-sm outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11"
    >
      <ArrowLeftIcon aria-hidden className="size-4" />
      {REVIEW_COPY.back}
    </Link>
  )

  if (rows.isError && !rows.data) {
    // Decided, cancelled or out of reach meanwhile: the request says what happened.
    const gone = isNotFound(rows.error) || errorReason(rows.error) !== null
    return (
      <div className="flex flex-col gap-4">
        {back}
        <div
          role={gone ? 'status' : 'alert'}
          className={cn('flex flex-col items-start gap-2', box)}
        >
          {gone ? REVIEW_COPY.notWaiting : apiErrorMessage(rows.error)}
          {!gone && (
            <Button
              variant="outline"
              onClick={() => void rows.refetch()}
              disabled={rows.isFetching}
              className="max-md:h-11"
            >
              Try again
            </Button>
          )}
        </div>
      </div>
    )
  }
  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-4">
      {back}
      <div className="flex flex-col gap-1">
        <h2 id={`${id}-title`} className="font-heading font-semibold text-lg">
          {REVIEW_COPY.title}
        </h2>
        <p className="text-muted-foreground text-sm">{REVIEW_COPY.line}</p>
      </div>
      <div
        aria-busy={rows.isFetching || undefined}
        className={cn(
          'flex flex-col gap-3',
          rows.isPlaceholderData && rows.isFetching && 'opacity-60',
        )}
      >
        {!rows.data ? (
          <div aria-hidden className="flex flex-col gap-2">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : phone ? (
          <PreviewCards rows={rows.data.items} project={project} />
        ) : (
          <PreviewTable rows={rows.data.items} project={project} />
        )}
        {rows.data && (
          <TeamPagination
            page={page}
            pageSize={PREVIEW_PAGE_SIZE}
            total={rows.data.total}
            onPage={onPage}
          />
        )}
      </div>
    </section>
  )
}
