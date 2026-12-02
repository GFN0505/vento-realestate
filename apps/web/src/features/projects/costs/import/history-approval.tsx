import type { BoqImportJob, BoqPendingChange } from '@vento/shared'
import { Clock3Icon } from 'lucide-react'
import { withLine } from '../budget-change-words'
import { CancelRequest, SeeRequest } from '../pending-parts'

/**
 * In Import history, an import or its Undo waiting for approval (decision 0038): who decides it,
 * **See the request**, and **Cancel request** for the maker. A waiting import is only ever its
 * maker's, so it can always be cancelled from here.
 */
export function HistoryApproval({
  job,
  change,
  projectId,
}: {
  job: BoqImportJob
  change: BoqPendingChange | undefined
  projectId: string
}) {
  const undo = job.status !== 'waiting'
  const requestId = change?.requestId ?? (undo ? null : job.approvalRequestId)
  const mine = change?.mine ?? !undo
  // The chip already says "Waiting for approval" for an import; an Undo's chip says Imported.
  const line = undo
    ? `Undo waiting for approval${change ? ` by ${change.waitingOn}` : ''}`
    : change && withLine(change.waitingOn)
  return (
    <>
      {line && (
        <span className="inline-flex w-full items-start gap-1.5 font-semibold text-status-amber-fg text-xs">
          <Clock3Icon aria-hidden className="mt-px size-3.5 shrink-0" />
          {line}
        </span>
      )}
      {requestId && (
        <>
          <SeeRequest requestId={requestId} mine={mine} />
          {mine && (
            <CancelRequest
              requestId={requestId}
              projectId={projectId}
              label={`Cancel request for ${job.fileName}`}
            />
          )}
        </>
      )}
    </>
  )
}
