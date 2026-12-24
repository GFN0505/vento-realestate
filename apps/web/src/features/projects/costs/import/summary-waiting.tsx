import type { BoqImportJob, BoqPendingChange } from '@vento/shared'
import { formatDateTimeYear } from '@vento/ui/lib/format-more'
import { Clock3Icon } from 'lucide-react'
import type { RefObject } from 'react'
import { StepTitle } from '@/features/import/step-title'
import { CHANGE_COPY, withLine } from '../budget-change-words'
import { naira } from '../money-words'
import { CancelRequest, PendingNote, SeeRequest } from '../pending-parts'
import { itemsText } from './import-words'

/** Under the "Waiting for approval" heading: "With Olumide Bankole" (it isn't said twice). */
const byLine = (change: BoqPendingChange | undefined) =>
  change ? withLine(change.waitingOn) : CHANGE_COPY.sentForApproval

/**
 * The summary of an import sent for approval (decision 0038): nothing is in the BoQ yet; who
 * decides it, and for the maker **Cancel request**, which makes it theirs to change again.
 */
export function WaitingSummary({
  job,
  change,
  projectId,
  titleId,
  heading,
}: {
  job: BoqImportJob
  /** Its request, from the BoQ's waiting changes. */
  change: BoqPendingChange | undefined
  projectId: string
  titleId: string
  heading: RefObject<HTMLHeadingElement | null>
}) {
  const requestId = change?.requestId ?? job.approvalRequestId
  return (
    <>
      <div className="flex items-start gap-3">
        <Clock3Icon aria-hidden className="mt-0.5 size-6 shrink-0 text-status-amber-fg" />
        <div className="flex flex-col gap-1">
          <StepTitle id={titleId} headingRef={heading}>
            {CHANGE_COPY.waitingStatus}
          </StepTitle>
          <p className="text-muted-foreground text-sm">
            {job.fileName} · by {job.createdBy.name} · {formatDateTimeYear(job.createdAt)}
          </p>
        </div>
      </div>
      {/* What the request asks to add: the job itself has no items until it's imported. */}
      <dl className="grid gap-3 rounded-lg border bg-card p-4 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">Items to add</dt>
          <dd className="font-heading font-semibold text-lg tabular-nums">
            {job.requestedItems === null ? '—' : itemsText(job.requestedItems)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Total</dt>
          <dd className="font-heading font-semibold text-lg tabular-nums">
            {job.requestedTotal ? naira(job.requestedTotal) : '—'}
          </dd>
        </div>
      </dl>
      <PendingNote
        line={byLine(change)}
        detail={CHANGE_COPY.importWaiting}
        actions={
          requestId && (
            <>
              <SeeRequest requestId={requestId} mine={change?.mine ?? true} />
              {(change?.mine ?? true) && (
                <CancelRequest requestId={requestId} projectId={projectId} />
              )}
            </>
          )
        }
      />
    </>
  )
}

/** On an imported job's summary while its Undo waits: who decides, and Cancel request. */
export function UndoWaiting({
  change,
  projectId,
}: {
  change: BoqPendingChange
  projectId: string
}) {
  return (
    <PendingNote
      line={`Undo waiting for approval by ${change.waitingOn}`}
      detail="The items stay in the BoQ until it's approved."
      actions={
        <>
          <SeeRequest requestId={change.requestId} mine={change.mine} />
          {change.mine && <CancelRequest requestId={change.requestId} projectId={projectId} />}
        </>
      }
    />
  )
}
