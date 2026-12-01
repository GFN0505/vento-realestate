import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { BoqImportJob } from '@vento/shared'
import { useState } from 'react'
import { ConfirmDialog } from '@/components/confirm-dialog'
import type { StatusTone } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Sheet } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { SheetFrame } from '@/features/team/sheet-frame'
import { formatDate, formatDayMonth } from '@/lib/format'
import { formatDateTime } from '@/lib/format-more'
import { useVisualViewportHeight } from '@/lib/use-visual-viewport'
import { naira } from '../money-words'
import { CancelImportDialog, HistoryRow, WaitingActions } from './history-row'
import { discardImport, undoImport } from './import-actions'
import type { ImportHistoryProps } from './import-history-lazy'
import { importsQuery } from './import-queries'
import { IMPORT_COPY, itemsText, undoBody } from './import-words'
import { useLast } from './use-last'
import { WaitingElsewhere } from './waiting-elsewhere'

function status(job: BoqImportJob): { tone: StatusTone; label: string } {
  if (job.status === 'imported') return { tone: 'emerald', label: 'Imported' }
  if (job.status === 'undone')
    return {
      tone: 'slate',
      // Short, so it sits under the name on a phone; who undid it is in the line below.
      label: `Undone${job.undoneAt ? ` ${formatDayMonth(job.undoneAt)}` : ''}`,
    }
  if (job.status === 'staged') return { tone: 'amber', label: 'Waiting' }
  return { tone: 'slate', label: 'Cancelled' }
}

/**
 * The project's imports (`?imports=1`; board ImportWizard's history link): file · by · date ·
 * items · total · status, with **Undo** while allowed, and a waiting import of your own to
 * continue or cancel.
 */
export function ImportHistorySheet({ projectId, open, onClose, canUndo }: ImportHistoryProps) {
  const queryClient = useQueryClient()
  const height = useVisualViewportHeight(open)
  const list = useQuery({ ...importsQuery(projectId), enabled: open })
  const [undoing, setUndoing] = useState<BoqImportJob | null>(null)
  const [pending, setPending] = useState(false)
  // A cancelled waiting import leaves the server's list; keep it here, marked, until closed.
  const [cancelled, setCancelled] = useState<BoqImportJob[]>([])
  const listed = list.data?.items ?? []
  const jobs = [...listed.filter((j) => !cancelled.some((c) => c.id === j.id)), ...cancelled].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt),
  )

  // Dialogs keep the last job while they close, so their words don't flicker (UI review polish).
  const [cancelling, setCancelling] = useState<BoqImportJob | null>(null)
  const [cancelPending, setCancelPending] = useState(false)
  const shownUndo = useLast(undoing)

  async function cancel() {
    if (!cancelling) return
    setCancelPending(true)
    await discardImport(queryClient, projectId, cancelling.id)
    setCancelled((c) => [...c, { ...cancelling, status: 'discarded' }])
    setCancelPending(false)
    setCancelling(null)
  }

  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetFrame
        height={height}
        title="Import history"
        description="BoQ imports on this project, newest first"
      >
        <WaitingElsewhere projectId={projectId} open={open} />
        {!list.data ? (
          list.isError ? (
            <p role="alert" className="text-muted-foreground text-sm">
              Import history couldn't load.{' '}
              <button
                type="button"
                onClick={() => void list.refetch()}
                className="font-semibold text-link"
              >
                Try again
              </button>
            </p>
          ) : (
            <Skeleton className="h-24 w-full" />
          )
        ) : jobs.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            No imports yet. Imported BoQs show here with Undo for 7 days.
          </p>
        ) : (
          <ul className="flex flex-col divide-y rounded-lg border">
            {jobs.map((job) => {
              const s = status(job)
              return (
                <HistoryRow
                  key={job.id}
                  title={job.fileName}
                  tone={s.tone}
                  status={s.label}
                  meta={[
                    job.undoneBy && `Undone by ${job.undoneBy.name}`,
                    job.importedBy?.name ?? job.createdBy.name,
                    formatDateTime(job.importedAt ?? job.createdAt),
                    job.status === 'imported' && itemsText(job.itemCount),
                    job.total && naira(job.total),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  note={
                    job.status === 'imported' &&
                    job.undoUntil &&
                    !job.canUndo &&
                    `Undo was available until ${formatDate(job.undoUntil)}.`
                  }
                  actions={
                    job.status === 'imported' && job.canUndo && canUndo ? (
                      <Button
                        variant="outline"
                        size="sm"
                        className="max-md:h-11 md:text-sm"
                        onClick={() => setUndoing(job)}
                      >
                        Undo
                      </Button>
                    ) : job.status === 'staged' ? (
                      <WaitingActions
                        projectId={projectId}
                        jobId={job.id}
                        onCancel={() => setCancelling(job)}
                      />
                    ) : undefined
                  }
                />
              )
            })}
          </ul>
        )}
      </SheetFrame>
      <ConfirmDialog
        open={undoing !== null}
        onOpenChange={(o) => !o && setUndoing(null)}
        title={IMPORT_COPY.undoTitle}
        cancelLabel={IMPORT_COPY.keepImport}
        confirmLabel={shownUndo ? `Remove ${itemsText(shownUndo.itemCount)}` : 'Remove'}
        destructive
        pending={pending}
        onConfirm={async () => {
          if (!undoing) return
          setPending(true)
          await undoImport(queryClient, projectId, undoing.id, undoing.itemCount)
          setPending(false)
          setUndoing(null)
        }}
      >
        {shownUndo ? undoBody(shownUndo.itemCount, shownUndo.editedSince) : ''}
      </ConfirmDialog>
      <CancelImportDialog
        open={cancelling !== null}
        onOpenChange={(o) => !o && setCancelling(null)}
        pending={cancelPending}
        onConfirm={() => void cancel()}
      />
    </Sheet>
  )
}
