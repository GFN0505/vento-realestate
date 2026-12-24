import { flagKycInput, type KycDetail } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { type RefObject, useRef, useState } from 'react'
import { NoteField } from './note-field'
import { useKycDecision } from './use-kyc-decision'

type Props = {
  open: boolean
  name: string
  kyc: KycDetail
  onClose: () => void
  /** The button that opened the dialog: focus goes back to it. */
  returnFocus?: RefObject<HTMLElement | null>
}

/**
 * Flag (plan §2): anyone with Compliance edit, the agent included, with a note saying what needs
 * checking. A flagged buyer's sales can't go live until someone verifies them.
 */
export function FlagDialog({ open, name, kyc, onClose, returnFocus }: Props) {
  const [note, setNote] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const decision = useKycDecision(name, kyc, onClose)
  const noteRef = useRef<HTMLTextAreaElement>(null)

  function confirm() {
    const parsed = flagKycInput.shape.note.safeParse(note)
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? 'Say what needs checking')
      return noteRef.current?.focus()
    }
    setProblem(null)
    void decision.decide('flagged', parsed.data)
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={`Flag ${name}'s KYC?`}
      confirmLabel="Flag KYC"
      destructive
      pending={decision.pending}
      returnFocus={returnFocus}
      initialFocus={noteRef}
      onConfirm={confirm}
      extra={
        <div className="flex flex-col gap-3">
          <NoteField
            id="flag-note"
            label="What needs checking?"
            value={note}
            onChange={(v) => {
              setNote(v)
              setProblem(null)
              decision.clearError()
            }}
            error={problem}
            inputRef={noteRef}
          />
          {decision.error && (
            <p role="alert" className="text-[13px] text-destructive">
              {decision.error}
            </p>
          )}
        </div>
      }
    >
      {name}'s sales can't go live until someone verifies the KYC.
    </ConfirmDialog>
  )
}
