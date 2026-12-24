import type { BoqPendingChange } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { Clock3Icon } from 'lucide-react'
import { editLine, itemWaitingLine } from './budget-change-words'
import { CancelRequest } from './pending-parts'

/**
 * Under an item waiting for approval (decision 0038): "Change waiting for approval by Olumide
 * Bankole", and **Cancel request** for the maker. The figures stay as they are until approved.
 */
export function WaitingLine({
  change,
  projectId,
  item,
  className,
}: {
  change: BoqPendingChange
  projectId: string
  /** The item's description, so each Cancel request is told apart by screen readers. */
  item: string
  className?: string
}) {
  const asked = editLine(change)
  return (
    <span className={cn('mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5', className)}>
      <span className="inline-flex items-start gap-1.5 font-semibold text-status-amber-fg text-xs">
        <Clock3Icon aria-hidden className="mt-px size-3.5 shrink-0" />
        {itemWaitingLine(change)}
      </span>
      {asked && <span className="text-xs tabular-nums">{asked}</span>}
      {change.mine && (
        <CancelRequest
          requestId={change.requestId}
          projectId={projectId}
          label={`Cancel request for ${item}`}
        />
      )}
    </span>
  )
}
