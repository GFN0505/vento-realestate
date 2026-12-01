import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { PHASE_LABELS, type ProjectDetail } from '@vento/shared'
import { CheckCircle2Icon } from 'lucide-react'
import { type ReactNode, useId, useRef, useState } from 'react'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button, buttonVariants } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { formatDate } from '@/lib/format'
import { formatDateTime } from '@/lib/format-more'
import { boqListQuery } from '../costs-queries'
import { naira } from '../money-words'
import { undoImport } from './import-actions'
import { importedPhasesKey, importsQuery } from './import-queries'
import { IMPORT_COPY, itemsText, undoBody, undoUntilLine } from './import-words'
import { StepTitle } from './step-title'

/**
 * Summary (board ImportWizard, step 5): what was added, each phase's budget now, **View BoQ**
 * and **Undo import** for 7 days (it removes exactly what this import added, edited or not).
 */
export function SummaryStep({ project, jobId }: { project: ProjectDetail; jobId: string }) {
  const id = useId()
  const queryClient = useQueryClient()
  const list = useQuery(importsQuery(project.id))
  const job = list.data?.items.find((j) => j.id === jobId)
  const boq = useQuery(boqListQuery({ projectId: project.id, page: 1 })).data
  const [asking, setAsking] = useState(false)
  const [pending, setPending] = useState(false)
  // After Undo the dialog closes onto the heading, now "Import undone" (UI review 1).
  const heading = useRef<HTMLHeadingElement>(null)
  // The confirm's words as it opened: undoing makes the job's count 0 while it closes.
  const [asked, setAsked] = useState({ items: 0, edited: 0 })
  // The phases this import added to (kept at commit); after a reload, the phases with items.
  const added = queryClient.getQueryData<string[]>(importedPhasesKey(jobId))

  if (!job) {
    if (list.isError)
      return (
        <SummaryNote>This import couldn't load. Check your connection and try again.</SummaryNote>
      )
    if (!list.data) return <Skeleton className="h-40 w-full" />
    return <SummaryNote>{IMPORT_COPY.notFound}</SummaryNote>
  }
  if (job.status === 'staged') {
    return (
      <SummaryNote>
        {IMPORT_COPY.notFinished}{' '}
        <Link
          to="/projects/$projectId/import-boq"
          params={{ projectId: project.id }}
          search={{ step: 'preview', job: job.id }}
          className="font-semibold text-link underline-offset-4 hover:underline"
        >
          Continue the import
        </Link>
      </SummaryNote>
    )
  }
  const undone = job.status === 'undone'
  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-4">
      <div className="flex items-start gap-3">
        <CheckCircle2Icon aria-hidden className="mt-0.5 size-6 shrink-0 text-status-emerald" />
        <div className="flex flex-col gap-1">
          <StepTitle id={`${id}-title`} headingRef={heading}>
            {undone ? IMPORT_COPY.undone : 'Import complete'}
          </StepTitle>
          <p className="text-muted-foreground text-sm">
            {job.fileName} · by {job.importedBy?.name ?? job.createdBy.name}
            {job.importedAt && ` · ${formatDateTime(job.importedAt)}`}
          </p>
        </div>
      </div>
      {undone ? (
        <p className="text-sm">
          Every item this import added was removed
          {job.undoneAt ? ` on ${formatDate(job.undoneAt)}` : ''}. Nothing else changed.
        </p>
      ) : (
        <>
          <dl className="grid gap-3 rounded-lg border bg-card p-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">Items added</dt>
              <dd className="font-heading font-semibold text-lg tabular-nums">{job.itemCount}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Total imported</dt>
              <dd className="font-heading font-semibold text-lg tabular-nums">
                {job.total ? naira(job.total) : '—'}
              </dd>
            </div>
          </dl>
          {boq && (
            <ul
              aria-label="Phase budgets now"
              className="flex flex-col gap-1 rounded-lg border bg-card p-4 text-sm tabular-nums"
            >
              {boq.summary.phases
                .filter((p) => (added ? added.includes(p.phase) : p.itemCount > 0))
                .map((p) => (
                  <li key={p.phaseId} className="flex justify-between gap-3">
                    <span>{PHASE_LABELS[p.phase]}</span>
                    <span className="font-medium">{naira(p.budget)}</span>
                  </li>
                ))}
            </ul>
          )}
        </>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Link
          to="/projects/$projectId"
          params={{ projectId: project.id }}
          search={{ tab: 'boq' }}
          className={buttonVariants({ className: 'max-md:h-11' })}
        >
          View BoQ
        </Link>
        {job.canUndo && !undone && (
          <Button
            variant="outline"
            onClick={() => {
              setAsked({ items: job.itemCount, edited: job.editedSince })
              setAsking(true)
            }}
            className="max-md:h-11"
          >
            Undo import
          </Button>
        )}
      </div>
      {job.undoUntil && !undone && (
        <p className="text-muted-foreground text-sm">{undoUntilLine(job.undoUntil)}</p>
      )}
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={IMPORT_COPY.undoTitle}
        cancelLabel={IMPORT_COPY.keepImport}
        confirmLabel={`Remove ${itemsText(asked.items)}`}
        returnFocus={heading}
        destructive
        pending={pending}
        onConfirm={async () => {
          setPending(true)
          await undoImport(queryClient, project.id, job.id, asked.items)
          setPending(false)
          setAsking(false)
        }}
      >
        {undoBody(asked.items, asked.edited)}
      </ConfirmDialog>
    </section>
  )
}

function SummaryNote({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="rounded-lg border bg-muted/40 px-4 py-3 text-sm">
      {children}
    </div>
  )
}
