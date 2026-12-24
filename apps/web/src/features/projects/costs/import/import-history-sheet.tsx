import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { BoqImportJob } from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { useState } from 'react'
import type { ImportHistoryProps } from '@/features/import/import-history-lazy'
import { projectQuery } from '../../projects-queries'
import { boqListQuery } from '../costs-queries'
import { HistoryApproval } from './history-approval'
import { historyMeta, historyStatus } from './history-meta'
import { CancelImportDialog, HistoryRow, WaitingActions } from './history-row'
import { discardImport } from './import-actions'
import { importsQuery } from './import-queries'
import { LastRequestNote } from './last-request'
import { useUndoImport } from './use-undo-import'
import { WaitingElsewhere } from './waiting-elsewhere'

/**
 * The project's imports (`?imports=1`; board ImportWizard's history link): file · by · date ·
 * items · total · status, with **Undo** while allowed, and a waiting import of your own to
 * continue or cancel.
 */
export function ImportHistorySheet({ projectId, open, onClose, canUndo }: ImportHistoryProps) {
  const queryClient = useQueryClient()
  const height = useVisualViewportHeight(open)
  const list = useQuery({ ...importsQuery(projectId), enabled: open })
  // Imports and Undos waiting for approval (decision 0038), from the BoQ's own read.
  const changes = useQuery({ ...boqListQuery({ projectId, page: 1 }), enabled: open }).data?.summary
    .pending
  const kept = Boolean(useQuery(projectQuery(projectId)).data?.costs?.baselinedAt)
  const undo = useUndoImport({ projectId, kept })
  // A cancelled waiting import leaves the server's list; keep it here, marked, until closed.
  const [cancelled, setCancelled] = useState<BoqImportJob[]>([])
  const listed = list.data?.items ?? []
  const jobs = [...listed.filter((j) => !cancelled.some((c) => c.id === j.id)), ...cancelled].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt),
  )

  // Dialogs keep the last job while they close, so their words don't flicker (UI review polish).
  const [cancelling, setCancelling] = useState<BoqImportJob | null>(null)
  const [cancelPending, setCancelPending] = useState(false)

  const waiting = (jobId: string, kind: 'import' | 'undo') =>
    changes?.find((c) => c.jobId === jobId && c.kind === kind)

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
              const s = historyStatus(job)
              return (
                <HistoryRow
                  key={job.id}
                  title={job.fileName}
                  tone={s.tone}
                  status={s.label}
                  meta={historyMeta(job)}
                  note={
                    job.status === 'staged' && job.lastRequest ? (
                      <LastRequestNote last={job.lastRequest} />
                    ) : (
                      job.status === 'imported' &&
                      job.undoUntil &&
                      !job.canUndo &&
                      `Undo was available until ${formatDate(job.undoUntil)}.`
                    )
                  }
                  actions={
                    job.status === 'waiting' || waiting(job.id, 'undo') ? (
                      <HistoryApproval
                        job={job}
                        change={waiting(job.id, job.status === 'waiting' ? 'import' : 'undo')}
                        projectId={projectId}
                      />
                    ) : job.status === 'imported' && job.canUndo && canUndo ? (
                      <Button
                        variant="outline"
                        size="sm"
                        className="max-md:h-11 md:text-sm"
                        disabled={undo.checking === job.id}
                        aria-busy={undo.checking === job.id || undefined}
                        onClick={() => undo.start(job)}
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
      {undo.dialogs}
      <CancelImportDialog
        open={cancelling !== null}
        onOpenChange={(o) => !o && setCancelling(null)}
        pending={cancelPending}
        onConfirm={() => void cancel()}
      />
    </Sheet>
  )
}
