import type { BoqPendingChange } from '@vento/shared'
import { SendForApprovalSheet } from '@/features/approvals/send/send-for-approval-sheet'
import { CHANGE_COPY, editLine, itemWaitingLine } from './budget-change-words'
import { ChangeSummaryView } from './change-summary'
import { CancelRequest, PendingNote, SeeRequest } from './pending-parts'
import type { ItemSave } from './use-item-save'

/**
 * *Send for approval* over the item sheet (decision 0038): the change, who decides it and
 * **Why?**. Closing it leaves the sheet as it was, with everything typed.
 */
export function ItemApproval({ save }: { save: ItemSave }) {
  const asking = save.asking
  return (
    <SendForApprovalSheet
      open={asking !== null}
      onOpenChange={(open) => !open && save.closeAsking()}
      summary={asking && <ChangeSummaryView note={CHANGE_COPY.sendNote} summary={asking.summary} />}
      chain={asking?.chain ?? null}
      blocked={asking?.blocked ?? null}
      pending={save.sending}
      error={save.sendError}
      onSend={(reason) => asking?.send(reason)}
    />
  )
}

/** At the top of a waiting item's sheet: what waits on whom, and **Cancel request** for the maker. */
export function ItemWaiting({
  change,
  projectId,
}: {
  change: BoqPendingChange
  projectId: string
}) {
  return (
    <PendingNote
      line={itemWaitingLine(change)}
      change={editLine(change)}
      detail={CHANGE_COPY.itemWaiting}
      actions={
        <>
          <SeeRequest requestId={change.requestId} mine={change.mine} />
          {change.mine && <CancelRequest requestId={change.requestId} projectId={projectId} />}
        </>
      }
    />
  )
}
