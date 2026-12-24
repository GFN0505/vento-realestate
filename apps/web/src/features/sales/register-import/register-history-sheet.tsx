import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { RegisterImportJob } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { StatusBadge, type StatusTone } from '@vento/ui/components/status-badge'
import { toastApiError } from '@vento/ui/lib/api-errors'
import { formatDate } from '@vento/ui/lib/format'
import { formatDateTimeYear } from '@vento/ui/lib/format-more'
import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Alert, AlertDescription } from '@vento/ui/ui/alert'
import { Button, buttonVariants } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { CircleAlertIcon } from 'lucide-react'
import { useState } from 'react'
import type { ImportHistoryProps } from '@/features/import/import-history-lazy'
import { client } from '@/lib/orpc'
import { refreshAfterRegister, registerImportsQuery } from './register-queries'
import { paidLine, plural, REGISTER_COPY } from './register-words'
import { useRegisterUndo } from './use-register-undo'

/** A history row's chip, in words and colour. */
export function historyStatus(job: RegisterImportJob): { tone: StatusTone; label: string } {
  if (job.status === 'imported') return { tone: 'emerald', label: 'Imported' }
  if (job.status === 'undone') {
    return { tone: 'slate', label: `Undone${job.undoneAt ? ` ${formatDate(job.undoneAt)}` : ''}` }
  }
  if (job.status === 'staged') return { tone: 'slate', label: 'Not finished' }
  return { tone: 'slate', label: 'Cancelled' }
}

/**
 * "Olumide Bankole · 14 Dec 2026, 10:04 · 238 units · 186 sales · ₦1,914,200,000.00". Paid to
 * date only for those who see money (the server leaves it out for the rest).
 */
export function historyMeta(job: RegisterImportJob): string {
  const s = job.status === 'imported' ? job.summary : null
  return [
    job.createdBy.name,
    formatDateTimeYear(job.importedAt ?? job.createdAt),
    s && plural(s.units.new + s.units.existing, 'unit', 'units'),
    s && plural(s.sales, 'sale', 'sales'),
    s && paidLine(s.paid),
  ]
    .filter(Boolean)
    .join(' · ')
}

const small = { variant: 'outline', size: 'sm', className: 'max-md:h-11 md:text-sm' } as const

/**
 * The project's sales register imports (`imports` in the Units pages' address, or `?imports=1`
 * on the import page), newest first: file · by · when · what it added · status, with **Undo**
 * while allowed and your own unfinished import to continue or cancel. Readable with Sales view.
 */
export function RegisterHistorySheet({ projectId, open, onClose, canUndo }: ImportHistoryProps) {
  const queryClient = useQueryClient()
  const height = useVisualViewportHeight(open)
  const list = useQuery({ ...registerImportsQuery(projectId), enabled: open })
  const undo = useRegisterUndo()
  const [cancelling, setCancelling] = useState<RegisterImportJob | null>(null)
  const [cancelPending, setCancelPending] = useState(false)
  const jobs = list.data?.items ?? []

  async function cancel() {
    if (!cancelling) return
    setCancelPending(true)
    try {
      await client.sales.registerImport.discard({ jobId: cancelling.id })
    } catch (error) {
      toastApiError(error)
    } finally {
      refreshAfterRegister(queryClient)
      setCancelPending(false)
      setCancelling(null)
    }
  }

  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetFrame
        height={height}
        title={REGISTER_COPY.historyTitle}
        description="Sales register imports on this project, newest first"
      >
        {undo.refusal && (
          <Alert variant="destructive" aria-live="polite" className="mb-3">
            <CircleAlertIcon aria-hidden />
            <AlertDescription>{undo.refusal}</AlertDescription>
          </Alert>
        )}
        {!list.data ? (
          list.isError ? (
            <p role="alert" className="text-muted-foreground text-sm">
              {REGISTER_COPY.historyError}{' '}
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
          <p className="text-muted-foreground text-sm">{REGISTER_COPY.historyEmpty}</p>
        ) : (
          <ul className="flex flex-col divide-y rounded-lg border">
            {jobs.map((job) => {
              const s = historyStatus(job)
              const expired =
                job.status === 'imported' &&
                job.undoUntil !== null &&
                new Date(job.undoUntil).getTime() < Date.now()
              return (
                <li key={job.id} className="flex flex-col gap-1.5 px-3 py-3 text-sm">
                  <span className="flex flex-col items-start gap-1 sm:flex-row sm:justify-between sm:gap-3">
                    <span className="min-w-0 break-words font-medium">{job.fileName}</span>
                    <StatusBadge tone={s.tone} className="shrink-0">
                      {s.label}
                    </StatusBadge>
                  </span>
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {historyMeta(job)}
                  </span>
                  {expired && job.undoUntil && (
                    <span className="text-muted-foreground text-xs">
                      Undo was available until {formatDate(job.undoUntil)}.
                    </span>
                  )}
                  {job.status === 'imported' && job.canUndo && canUndo && (
                    <span className="flex flex-wrap gap-2">
                      <Button
                        {...small}
                        aria-label={`Undo import ${job.fileName}`}
                        onClick={() => undo.start(job)}
                      >
                        Undo
                      </Button>
                    </span>
                  )}
                  {job.status === 'staged' && canUndo && (
                    <span className="flex flex-wrap gap-2">
                      <Link
                        to="/sales/import"
                        search={{ project: projectId, step: 'preview', job: job.id }}
                        aria-label={`Continue ${job.fileName}`}
                        className={buttonVariants(small)}
                      >
                        Continue
                      </Link>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="max-md:h-11 md:text-sm"
                        aria-label={`Cancel import ${job.fileName}`}
                        onClick={() => setCancelling(job)}
                      >
                        {REGISTER_COPY.cancelImport}
                      </Button>
                    </span>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </SheetFrame>
      {undo.dialogs}
      <ConfirmDialog
        open={cancelling !== null}
        onOpenChange={(o) => !o && setCancelling(null)}
        title={REGISTER_COPY.cancelTitle}
        cancelLabel={REGISTER_COPY.keepIt}
        confirmLabel={REGISTER_COPY.cancelImport}
        destructive
        pending={cancelPending}
        onConfirm={() => void cancel()}
      >
        {REGISTER_COPY.cancelBody}
      </ConfirmDialog>
    </Sheet>
  )
}
