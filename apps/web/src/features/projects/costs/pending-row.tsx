import { type BoqPendingChange, PHASE_LABELS, type ProjectPhase } from '@vento/shared'
import { pendingLine, withLine } from './budget-change-words'
import { CancelRequest, SeeRequest } from './pending-parts'

/** One waiting change in a strip: what, who decides it, See the request, the maker's Cancel. */
export function PendingRow({
  change,
  projectId,
  phase,
}: {
  change: BoqPendingChange
  projectId: string
  phase: ProjectPhase | undefined
}) {
  const line = pendingLine(change)
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 py-2 first:pt-1 last:pb-0">
      <span className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
        <span className="wrap-anywhere tabular-nums">
          {phase && <span className="text-muted-foreground">{PHASE_LABELS[phase]} · </span>}
          {line}
        </span>
        <span className="flex flex-wrap items-center gap-x-1 text-muted-foreground text-xs">
          {withLine(change.waitingOn)}
          <span aria-hidden>·</span>
          <SeeRequest requestId={change.requestId} mine={change.mine} />
        </span>
      </span>
      {change.mine && (
        <CancelRequest
          requestId={change.requestId}
          projectId={projectId}
          label={`Cancel request: ${line}`}
        />
      )}
    </li>
  )
}
