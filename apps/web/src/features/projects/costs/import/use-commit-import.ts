import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { BoqImportCountsOutput, ProjectDetail } from '@vento/shared'
import { toastApiError } from '@vento/ui/lib/api-errors'
import { errorReason } from '@vento/ui/lib/error-data'
import { useState } from 'react'
import { toast } from 'sonner'
import { client, orpc } from '@/lib/orpc'
import { boqChangePreview, type Gate, gateOf, RUN } from '../boq-gate'
import { boqRefusal } from '../boq-refusal'
import { refreshAfterImport, undoImport } from './import-actions'
import { importCountsQuery, importedPhasesKey } from './import-queries'
import { itemsText } from './import-words'

type Options = {
  project: ProjectDetail
  jobId: string
  counts: BoqImportCountsOutput | undefined
  onCommitting: (on: boolean) => void
  onImported: () => void
}

/**
 * Import (step 4) in one transaction on the server. On a project whose original budget is kept
 * (decision 0038) the import waits for approval as one request with its total: the step says so
 * before anyone presses anything (`approvals.preview`), and **Send for approval** asks **Why?**.
 * `gate` is null while the preview loads.
 */
export function useCommitImport({ project, jobId, counts, onCommitting, onImported }: Options) {
  const queryClient = useQueryClient()
  const kept = Boolean(project.costs?.baselinedAt)
  const preview = useQuery({
    ...boqChangePreview({ type: 'project', id: project.id }, counts?.total ?? '0.00'),
    enabled: kept && counts !== undefined,
  })
  const gate: Gate | null = !kept
    ? RUN
    : preview.data
      ? gateOf(preview.data)
      : preview.isError
        ? RUN
        : null
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [asking, setAsking] = useState(false)
  // Undo is Projects edit (question 12); on a kept budget it goes through approval from the
  // summary, so the toast doesn't offer it.
  const canUndo = project.readOnly === null && project.can.edit && !kept

  async function commit(reason?: string) {
    setError(null)
    setPending(true)
    onCommitting(true)
    try {
      const { job, waiting } = await client.projects.boqImport.commit({
        jobId,
        ...(reason && { reason }),
      })
      // The staged job is gone (or frozen while it waits): no Back into a live preview (C2).
      // The summary lists the phases this import added to (UI review polish).
      queryClient.setQueryData(importedPhasesKey(jobId), counts?.perPhase.map((p) => p.phase) ?? [])
      queryClient.removeQueries({ queryKey: importCountsQuery(jobId).queryKey })
      queryClient.removeQueries({
        queryKey: orpc.projects.boqImport.rows.key({ input: { jobId } }),
      })
      refreshAfterImport(queryClient, project.id)
      setAsking(false)
      if (waiting) toast.success(waiting.notice)
      else {
        const count = job.itemCount
        toast.success(`BoQ imported · ${itemsText(count)}`, {
          duration: 8000,
          ...(canUndo && {
            action: {
              label: 'Undo',
              onClick: () =>
                void undoImport(queryClient, project.id, jobId, count).then(
                  (undone) => !undone.ok && toastApiError(boqRefusal(undone.error, 'undo')),
                ),
            },
          }),
        })
      }
      onImported()
    } catch (caught) {
      onCommitting(false)
      // The budget was kept a moment ago: ask Why? now.
      if (!reason && errorReason(caught) === 'reason_required') setAsking(true)
      else setError(boqRefusal(caught, 'item'))
    } finally {
      setPending(false)
    }
  }

  return {
    gate,
    pending,
    error,
    asking,
    /** Import, or open *Send for approval* first. */
    start: () => (gate?.ask ? setAsking(true) : void commit()),
    send: (reason: string) => void commit(reason),
    closeAsking: () => {
      setAsking(false)
      setError(null)
    },
  }
}
