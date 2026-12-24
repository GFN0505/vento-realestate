import { useQueryClient } from '@tanstack/react-query'
import { BOQ_APPROVAL_SUBJECT, type BoqImportJob } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { toastApiError } from '@vento/ui/lib/api-errors'
import { errorReason } from '@vento/ui/lib/error-data'
import { type RefObject, useState } from 'react'
import { SendForApprovalSheet } from '@/features/approvals/send/send-for-approval-sheet'
import { type Gate, gateFor } from '../boq-gate'
import { boqRefusal } from '../boq-refusal'
import { CHANGE_COPY, undoSummary } from '../budget-change-words'
import { ChangeSummaryView } from '../change-summary'
import { undoImport } from './import-actions'
import { IMPORT_COPY, itemsText, undoBody } from './import-words'

type Asked = { job: BoqImportJob; gate: Gate }

/**
 * **Undo import**, from the summary or the history. It asks first (it removes items for good);
 * on a project whose original budget is kept and a rule that applies (decision 0038) the ask is
 * *Send for approval* with **Why?** instead, and nothing goes until it's approved.
 */
export function useUndoImport({
  projectId,
  kept,
  returnFocus,
}: {
  projectId: string
  /** The original budget is kept, as far as the page knows: ask `approvals.preview` first. */
  kept: boolean
  returnFocus?: RefObject<HTMLElement | null>
}) {
  const queryClient = useQueryClient()
  // Kept while the dialogs close, so their words don't flicker (UI review polish); the counts
  // are as they were when asked, since undoing makes the job's count 0.
  const [asked, setAsked] = useState<Asked | null>(null)
  const [open, setOpen] = useState<'confirm' | 'send' | null>(null)
  const [checking, setChecking] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)

  async function start(job: BoqImportJob) {
    setError(null)
    if (!kept) {
      setAsked({ job, gate: { ask: false } })
      return setOpen('confirm')
    }
    setChecking(job.id)
    // An Undo asks for what it would remove now (edits included), not what was imported.
    const gate = await gateFor(
      queryClient,
      { type: BOQ_APPROVAL_SUBJECT.job, id: job.id },
      job.undoTotal ?? job.total ?? '0.00',
    )
    setChecking(null)
    setAsked({ job, gate })
    setOpen(gate.ask ? 'send' : 'confirm')
  }

  async function run(reason?: string) {
    if (!asked) return
    setPending(true)
    const result = await undoImport(
      queryClient,
      projectId,
      asked.job.id,
      asked.job.itemCount,
      reason,
    )
    setPending(false)
    if (result.ok) return setOpen(null)
    // The budget was kept a moment ago: ask Why? now, rather than fail.
    if (!reason && errorReason(result.error) === 'reason_required') {
      setAsked({ ...asked, gate: { ask: true, chain: null, blocked: null } })
      return setOpen('send')
    }
    // The limit says how long to wait; an Undo someone else asked for isn't theirs to cancel (the
    // history row, refreshed, says who it waits on).
    const refusal = boqRefusal(result.error, 'undo')
    if (open === 'send') return setError(refusal)
    toastApiError(refusal)
    setOpen(null)
  }

  const job = asked?.job
  const gate = asked?.gate
  const dialogs = (
    <>
      <ConfirmDialog
        open={open === 'confirm'}
        onOpenChange={(o) => !o && setOpen(null)}
        title={IMPORT_COPY.undoTitle}
        cancelLabel={IMPORT_COPY.keepImport}
        confirmLabel={job ? `Remove ${itemsText(job.itemCount)}` : 'Remove'}
        returnFocus={returnFocus}
        destructive
        pending={pending}
        onConfirm={() => void run()}
      >
        {job ? undoBody(job.itemCount, job.editedSince) : ''}
      </ConfirmDialog>
      <SendForApprovalSheet
        open={open === 'send'}
        onOpenChange={(o) => !o && setOpen(null)}
        summary={
          job && (
            <ChangeSummaryView
              note={CHANGE_COPY.undoNote}
              summary={undoSummary(
                job.fileName,
                itemsText(job.itemCount),
                job.undoTotal ?? job.total,
              )}
            />
          )
        }
        chain={gate?.ask ? gate.chain : null}
        blocked={gate?.ask ? gate.blocked : null}
        pending={pending}
        error={error}
        onSend={(reason) => void run(reason)}
      />
    </>
  )

  return {
    start: (job: BoqImportJob) => void start(job),
    /** The job whose preview is being read (its Undo button spins). */
    checking,
    dialogs,
  }
}
