import { ORPCError } from '@orpc/client'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ListIssuesOutput } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { NotebookPenIcon } from 'lucide-react'
import { useRef } from 'react'
import { orpc } from '@/lib/orpc'
import { diaryEntryQuery, issueQuery } from '../feed/diary-queries'
import { areaName, dateTimeText } from '../feed/feed-words'
import { useRelink } from '../feed/use-relink'
import { IssueAction, IssueCard } from './issue-card'
import type { IssueSheetProps } from './issue-sheet-lazy'
import { ISSUE_COPY } from './issue-words'

/** The issue from any list already read, so a row opens at once. */
function cachedRow(queryClient: ReturnType<typeof useQueryClient>, id: string) {
  const lists = queryClient.getQueriesData<ListIssuesOutput>({
    queryKey: orpc.projects.issues.list.key(),
  })
  for (const [, data] of lists) {
    const row = data?.items.find((i) => i.id === id)
    if (row) return row
  }
  return undefined
}

/**
 * An issue over the Issues tab (`?issue=`; side-sheet archetype): what's wrong, its photo, who
 * raised it; the footer holds **Resolve** (with Undo) or **Reopen** as its one primary button,
 * and **Open entry**. A shared link reads the one issue (`issues.get`).
 */
export function IssueSheet({ issueId, onClose, onOpenEntry, canResolve }: IssueSheetProps) {
  const queryClient = useQueryClient()
  const online = useOnline()
  const open = issueId !== undefined
  const last = useRef(issueId)
  if (issueId) last.current = issueId
  const id = issueId ?? last.current ?? ''
  const height = useVisualViewportHeight(open)
  const cached = id ? cachedRow(queryClient, id) : undefined
  const one = useQuery({ ...issueQuery(id), enabled: id !== '' && !cached })
  const row = cached ?? one.data
  const entryQuery = useQuery({ ...diaryEntryQuery(row?.entryId ?? ''), enabled: Boolean(row) })
  const entry = entryQuery.data
  const issue = entry?.issue ?? row
  const gone = one.error instanceof ORPCError && one.error.code === 'NOT_FOUND'
  const photo = entry?.issue?.photoId
    ? entry.photos.find((p) => p.id === entry.issue?.photoId && !p.hidden)
    : undefined
  const relink = useRelink(entry?.linksExpireAt ?? null, () => void entryQuery.refetch())
  // Resolve waits for the entry: it says whether the entry was archived meanwhile.
  const action = issue && canResolve && online && entry?.archivedAt == null

  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetFrame
        height={height}
        title={row ? `${areaName(row.area)} · ${row.project.name}` : 'Issue'}
        description={row ? `Raised ${dateTimeText(row.raisedAt)}` : undefined}
        footer={
          row ? (
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                variant="outline"
                onClick={() => onOpenEntry(row.entryId)}
                className="max-md:h-11"
              >
                <NotebookPenIcon aria-hidden />
                {ISSUE_COPY.openEntry}
              </Button>
              {action && (
                <IssueAction issue={issue} primary disabled={!entry && !entryQuery.isError} />
              )}
            </div>
          ) : undefined
        }
      >
        {gone ? (
          <p role="alert" className="text-[13px] text-muted-foreground">
            {ISSUE_COPY.gone}
          </p>
        ) : one.isError && !row ? (
          <div
            role="alert"
            className="flex flex-col items-start gap-3 text-[13px] text-muted-foreground"
          >
            {ISSUE_COPY.loadOneError}
            <button
              type="button"
              onClick={() => void one.refetch()}
              disabled={one.isFetching}
              className="font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:py-2"
            >
              Try again
            </button>
          </div>
        ) : !issue ? (
          <div aria-hidden className="flex flex-col gap-3">
            <Skeleton className="h-5 w-24 rounded-full" />
            <Skeleton className="h-3.5 w-full" />
            <Skeleton className="h-3.5 w-2/3" />
          </div>
        ) : (
          <IssueCard
            issue={issue}
            canChange={false}
            photo={
              photo?.thumbUrl ? (
                <img
                  src={photo.thumbUrl}
                  alt={`Issue: ${issue.description}`}
                  width={400}
                  height={300}
                  loading="lazy"
                  decoding="async"
                  onError={relink}
                  className="aspect-4/3 w-full max-w-sm rounded-lg border object-cover"
                />
              ) : undefined
            }
          />
        )}
      </SheetFrame>
    </Sheet>
  )
}
