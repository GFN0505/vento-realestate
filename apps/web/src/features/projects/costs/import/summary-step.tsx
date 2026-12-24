import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { PHASE_LABELS, type ProjectDetail } from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import { formatDateTimeYear } from '@vento/ui/lib/format-more'
import { Button, buttonVariants } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { CheckCircle2Icon, LoaderCircleIcon } from 'lucide-react'
import { type ReactNode, useId, useRef } from 'react'
import { StepTitle } from '@/features/import/step-title'
import { boqListQuery } from '../costs-queries'
import { naira } from '../money-words'
import { importedPhasesKey, importsQuery } from './import-queries'
import { IMPORT_COPY, undoUntilLine } from './import-words'
import { LastRequestNote } from './last-request'
import { UndoWaiting, WaitingSummary } from './summary-waiting'
import { useUndoImport } from './use-undo-import'

/**
 * Summary (board ImportWizard, step 5): what was added, each phase's budget now, **View BoQ**
 * and **Undo import** for 7 days (it removes exactly what this import added, edited or not).
 * An import sent for approval (decision 0038) shows *Waiting for approval* instead.
 */
export function SummaryStep({ project, jobId }: { project: ProjectDetail; jobId: string }) {
  const id = useId()
  const queryClient = useQueryClient()
  const list = useQuery(importsQuery(project.id))
  const job = list.data?.items.find((j) => j.id === jobId)
  const boq = useQuery(boqListQuery({ projectId: project.id, page: 1 })).data
  // After Undo the dialog closes onto the heading, now "Import undone" (UI review 1).
  const heading = useRef<HTMLHeadingElement>(null)
  const undo = useUndoImport({
    projectId: project.id,
    kept: Boolean(project.costs?.baselinedAt),
    returnFocus: heading,
  })
  const waitingOn = (kind: 'import' | 'undo') =>
    boq?.summary.pending.find((p) => p.kind === kind && p.jobId === jobId)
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
        {job.lastRequest && (
          <LastRequestNote last={job.lastRequest} className="mb-1.5 font-medium" />
        )}
        {/* Its own paragraph: what ended the request, then where the import stands. */}
        <p>
          {IMPORT_COPY.notFinished}{' '}
          <Link
            to="/projects/$projectId/import-boq"
            params={{ projectId: project.id }}
            search={{ step: 'preview', job: job.id }}
            className="font-semibold text-link underline-offset-4 hover:underline"
          >
            Continue the import
          </Link>
        </p>
      </SummaryNote>
    )
  }
  if (job.status === 'waiting') {
    return (
      <section aria-labelledby={`${id}-title`} className="flex flex-col gap-4">
        <WaitingSummary
          job={job}
          change={waitingOn('import')}
          projectId={project.id}
          titleId={`${id}-title`}
          heading={heading}
        />
        <ViewBoq projectId={project.id} />
      </section>
    )
  }
  const undone = job.status === 'undone'
  const undoWaiting = waitingOn('undo')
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
            {job.importedAt && ` · ${formatDateTimeYear(job.importedAt)}`}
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
      {undoWaiting && <UndoWaiting change={undoWaiting} projectId={project.id} />}
      <div className="flex flex-wrap items-center gap-2">
        <ViewBoq projectId={project.id} />
        {job.canUndo && !undone && !undoWaiting && (
          <Button
            variant="outline"
            onClick={() => undo.start(job)}
            disabled={undo.checking === job.id}
            className="max-md:h-11"
          >
            {undo.checking === job.id && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            Undo import
          </Button>
        )}
      </div>
      {job.undoUntil && !undone && !undoWaiting && (
        <p className="text-muted-foreground text-sm">{undoUntilLine(job.undoUntil)}</p>
      )}
      {undo.dialogs}
    </section>
  )
}

function ViewBoq({ projectId }: { projectId: string }) {
  return (
    <Link
      to="/projects/$projectId"
      params={{ projectId }}
      search={{ tab: 'boq' }}
      className={buttonVariants({ className: 'max-md:h-11 self-start' })}
    >
      View BoQ
    </Link>
  )
}

function SummaryNote({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="rounded-lg border bg-muted/40 px-4 py-3 text-sm">
      {children}
    </div>
  )
}
