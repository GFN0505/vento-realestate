import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ProjectDetail } from '@vento/shared'
import { LoaderCircleIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { toast } from 'sonner'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { apiErrorMessage } from '@/lib/api-errors'
import { useOnline } from '@/lib/connection'
import { client, orpc } from '@/lib/orpc'
import { boqListQuery } from '../costs-queries'
import { naira } from '../money-words'
import { refreshAfterImport, undoImport } from './import-actions'
import { importCountsQuery, importedPhasesKey } from './import-queries'
import { addedToLine, IMPORT_COPY, itemsText, undoFromToday } from './import-words'
import { StepBar } from './step-footer'
import { StepTitle } from './step-title'

type Props = {
  project: ProjectDetail
  jobId: string
  /** While the import runs, and once it has: the page stops asking before leaving (C2). */
  onCommitting: (on: boolean) => void
  onImported: () => void
  onBack: () => void
}

/**
 * Import (board ImportWizard, step 4): what will be added, in full, and the one button that
 * writes it, "Import 612 items". One transaction on the server; nothing else saves before it.
 */
export function ImportStep({ project, jobId, onCommitting, onImported, onBack }: Props) {
  const id = useId()
  const queryClient = useQueryClient()
  const online = useOnline()
  const counts = useQuery(importCountsQuery(jobId))
  const c = counts.data
  // What's on the BoQ already (unfiltered page 1, the tab's own cache): the import adds to it.
  const boq = useQuery(boqListQuery({ projectId: project.id, page: 1 })).data?.summary
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)
  // Undo is Projects edit (question 12): someone who can only add items gets no toast button.
  const canUndo = project.readOnly === null && project.can.edit

  if (!c) {
    return counts.isError ? (
      <p role="alert" className="text-destructive text-sm">
        {apiErrorMessage(counts.error)}
      </p>
    ) : (
      <Skeleton className="h-40 w-full" />
    )
  }

  const off = pending || !online || c.needsFix > 0 || c.ready === 0

  async function commit() {
    setError(null)
    setPending(true)
    onCommitting(true)
    try {
      const { job } = await client.projects.boqImport.commit({ jobId })
      // The staged job is gone: no Back into a live preview of it (C2).
      // The summary lists the phases this import added to (UI review polish).
      queryClient.setQueryData(importedPhasesKey(jobId), c?.perPhase.map((p) => p.phase) ?? [])
      queryClient.removeQueries({ queryKey: importCountsQuery(jobId).queryKey })
      queryClient.removeQueries({
        queryKey: orpc.projects.boqImport.rows.key({ input: { jobId } }),
      })
      refreshAfterImport(queryClient, project.id)
      const count = job.itemCount
      toast.success(`BoQ imported · ${itemsText(count)}`, {
        duration: 8000,
        ...(canUndo && {
          action: {
            label: 'Undo',
            onClick: () => void undoImport(queryClient, project.id, jobId, count),
          },
        }),
      })
      onImported()
    } catch (caught) {
      onCommitting(false)
      setError(caught)
    } finally {
      setPending(false)
    }
  }

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-4">
      <StepTitle id={`${id}-title`}>
        Ready to import {itemsText(c.ready)} into {project.name}
      </StepTitle>
      <dl className="grid gap-3 rounded-lg border bg-card p-4 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground">Total</dt>
          <dd className="font-heading font-semibold text-lg tabular-nums">{naira(c.total)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">New materials</dt>
          <dd className="font-heading font-semibold text-lg tabular-nums">{c.newMaterials}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Rows skipped</dt>
          <dd className="font-heading font-semibold text-lg tabular-nums">{c.skipped}</dd>
        </div>
      </dl>
      {boq && boq.itemCount > 0 && (
        <p className="text-sm">{addedToLine(c.ready, boq.itemCount, boq.total)}</p>
      )}
      <p className="text-muted-foreground text-sm">
        Phase budgets and progress weights will update. You can undo this whole import until{' '}
        {undoFromToday()}.
      </p>
      <SaveErrorAlert error={error} />
      <StepBar>
        <Button variant="outline" onClick={onBack} disabled={pending} className="max-md:h-11">
          Back
        </Button>
        <span id={`${id}-why`} role="status" className="flex-1 text-muted-foreground text-sm">
          {online ? '' : IMPORT_COPY.offline}
        </span>
        <Button
          onClick={() => void commit()}
          disabled={off}
          aria-describedby={off && !online ? `${id}-why` : undefined}
          className="max-md:h-11"
        >
          {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
          Import {itemsText(c.ready)}
        </Button>
      </StepBar>
    </section>
  )
}
