import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { BoqWaitingImport } from '@vento/shared'
import { formatDateTimeYear } from '@vento/ui/lib/format-more'
import { useState } from 'react'
import { CancelImportDialog, HistoryRow, WaitingActions } from './history-row'
import { discardImport } from './import-actions'
import { waitingImportsQuery } from './import-queries'
import { IMPORT_COPY } from './import-words'

/**
 * Your waiting imports on other projects (C4): a person may have three waiting at once across
 * every project, so the "too many imports" way out needs them all in one place, each to continue
 * on its own project or cancel here (asked first, UI review 9).
 */
export function WaitingElsewhere({ projectId, open }: { projectId: string; open: boolean }) {
  const queryClient = useQueryClient()
  const waiting = useQuery({ ...waitingImportsQuery(), enabled: open })
  const [cancelled, setCancelled] = useState<ReadonlySet<string>>(new Set())
  const [cancelling, setCancelling] = useState<BoqWaitingImport | null>(null)
  const [pending, setPending] = useState(false)
  // Kept as first seen, so a cancelled one stays in the list, marked, until the sheet closes.
  const [seen, setSeen] = useState(waiting.data?.items ?? [])
  const fresh = waiting.data?.items ?? []
  const merged = [...fresh, ...seen.filter((j) => !fresh.some((f) => f.id === j.id))]
  if (merged.length !== seen.length) setSeen(merged)
  const jobs = merged.filter((j) => j.projectId !== projectId)
  if (jobs.length === 0) return null

  async function cancel() {
    if (!cancelling) return
    setPending(true)
    await discardImport(queryClient, cancelling.projectId, cancelling.id)
    setCancelled((s) => new Set(s).add(cancelling.id))
    void queryClient.invalidateQueries({ queryKey: waitingImportsQuery().queryKey })
    setPending(false)
    setCancelling(null)
  }

  return (
    <section aria-labelledby="waiting-elsewhere" className="flex flex-col gap-2">
      <h3 id="waiting-elsewhere" className="font-semibold text-sm">
        Your waiting imports on other projects
      </h3>
      <ul className="flex flex-col divide-y rounded-lg border">
        {jobs.map((job) => {
          const gone = cancelled.has(job.id)
          // Sent for approval (decision 0038): its place frees up once the request is cancelled.
          const approval = job.status === 'waiting'
          return (
            <HistoryRow
              key={job.id}
              title={job.fileName}
              tone={approval ? 'amber' : 'slate'}
              status={
                gone ? 'Cancelled' : approval ? 'Waiting for approval' : IMPORT_COPY.notFinishedChip
              }
              meta={`${job.projectName} · ${formatDateTimeYear(job.createdAt)}`}
              note={approval && 'Cancel its request in Approvals to free its place.'}
              actions={
                gone || approval ? undefined : (
                  <WaitingActions
                    projectId={job.projectId}
                    jobId={job.id}
                    label={`${job.fileName} on ${job.projectName}`}
                    onCancel={() => setCancelling(job)}
                  />
                )
              }
            />
          )
        })}
      </ul>
      <CancelImportDialog
        open={cancelling !== null}
        onOpenChange={(o) => !o && setCancelling(null)}
        pending={pending}
        onConfirm={() => void cancel()}
      />
    </section>
  )
}
