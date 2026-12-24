import { useQuery } from '@tanstack/react-query'
import { ISSUE_TYPE_LABELS, ISSUE_TYPES, type IssueType } from '@vento/shared'
import { EmptyState } from '@vento/ui/components/empty-state'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { NativeSelect } from '@vento/ui/components/native-select'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { CircleCheckIcon, CloudOffIcon } from 'lucide-react'
import { TeamPagination } from '@/features/team/team-pagination'
import { ISSUES_PAGE_SIZE, issuesListQuery } from '../feed/diary-queries'
import { IssueRow } from './issue-row'
import { preloadIssueSheet } from './issue-sheet-lazy'
import { ISSUE_COPY, ISSUE_STATUS_CHIPS, issuesEmptyText } from './issue-words'

export type IssuesStatus = 'open' | 'resolved' | 'all'

type Props = {
  projectId: string
  status: IssuesStatus
  type: IssueType | undefined
  page: number
  onFilter: (patch: { status?: IssuesStatus; type?: IssueType | null }) => void
  onPage: (page: number) => void
  onOpen: (id: string) => void
}

/** "3 open · 1 safety, 2 quality". */
export function openCountsText(c: {
  open: number
  safety: number
  quality: number
  other: number
}) {
  if (c.open === 0) return 'None open'
  const kinds = ISSUE_TYPES.filter((t) => c[t] > 0).map((t) => `${c[t]} ${t}`)
  return `${c.open} open · ${kinds.join(', ')}`
}

/**
 * A project's Issues tab (list archetype): Open · Resolved · All and a kind, then the issues,
 * oldest open first from the server. Each opens its sheet with **Resolve**.
 */
export function IssuesList({ projectId, status, type, page, onFilter, onPage, onOpen }: Props) {
  const list = useQuery(issuesListQuery({ projectId, status, type, page }))
  const data = list.data
  return (
    <section
      aria-labelledby="issues-title"
      className="flex flex-col gap-4 rounded-[10px] border bg-card py-4 sm:py-5"
    >
      <div className="flex flex-col gap-3 px-4 sm:px-5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h2 id="issues-title" className="font-heading font-semibold text-[15px]">
            {ISSUE_COPY.title}
          </h2>
          {data && (
            <span className="text-muted-foreground text-xs tabular-nums">
              {openCountsText(data.counts)}
            </span>
          )}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <FilterChips
            label="Show"
            chips={ISSUE_STATUS_CHIPS}
            value={status}
            onChange={(next) => onFilter({ status: next })}
          />
          <div className="sm:w-44">
            <label htmlFor="issue-type" className="sr-only">
              Kind of issue
            </label>
            <NativeSelect
              id="issue-type"
              value={type ?? ''}
              onChange={(e) => onFilter({ type: (e.target.value || null) as IssueType | null })}
            >
              <option value="">All kinds</option>
              {ISSUE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {ISSUE_TYPE_LABELS[t]}
                </option>
              ))}
            </NativeSelect>
          </div>
        </div>
      </div>
      <div
        aria-busy={list.isFetching || undefined}
        className={cn(
          'transition-opacity duration-150',
          list.isPlaceholderData && list.isFetching && 'opacity-60',
        )}
      >
        {list.isError && !data ? (
          <EmptyState
            icon={CloudOffIcon}
            className="mx-4 border-0 sm:mx-5"
            action={
              <Button
                variant="outline"
                onClick={() => void list.refetch()}
                disabled={list.isFetching}
                className="max-md:h-11"
              >
                Try again
              </Button>
            }
          >
            <span role="alert">{ISSUE_COPY.loadError}</span>
          </EmptyState>
        ) : !data ? (
          <ul aria-hidden className="divide-y border-t">
            {[0, 1, 2].map((i) => (
              <li key={i} className="flex min-h-[60px] items-center gap-3 px-4 sm:px-5">
                <Skeleton className="h-5 w-20 rounded-full" />
                <div className="flex flex-1 flex-col gap-1.5">
                  <Skeleton className="h-3.5 w-3/4" />
                  <Skeleton className="h-3 w-1/3" />
                </div>
              </li>
            ))}
          </ul>
        ) : data.items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 border-t px-4 py-10 text-center">
            <CircleCheckIcon aria-hidden className="size-5 text-status-emerald" />
            <p className="text-[13px] text-muted-foreground">
              {issuesEmptyText(status, type !== undefined, true)}
            </p>
            {status === 'open' && !type && (
              <p className="max-w-sm text-muted-foreground text-xs">{ISSUE_COPY.howToRaise}</p>
            )}
          </div>
        ) : (
          <ul aria-label={ISSUE_COPY.title} className="divide-y border-t">
            {data.items.map((row) => (
              <IssueRow key={row.id} row={row} onOpen={onOpen} onIntent={preloadIssueSheet} />
            ))}
          </ul>
        )}
      </div>
      {data && data.total > ISSUES_PAGE_SIZE && (
        <div className="px-4 sm:px-5">
          <TeamPagination
            page={page}
            pageSize={ISSUES_PAGE_SIZE}
            total={data.total}
            onPage={onPage}
          />
        </div>
      )}
    </section>
  )
}
