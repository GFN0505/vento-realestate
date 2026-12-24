import { KYC_NOTE_MIN, type KycDetail } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { CheckIcon, MinusIcon } from 'lucide-react'
import { type RefObject, useRef, useState } from 'react'
import { idLine, pepText, sourceText } from './kyc-words'
import { NoteField } from './note-field'
import { useKycDecision } from './use-kyc-decision'

type Props = {
  open: boolean
  name: string
  company: boolean
  kyc: KycDetail
  onClose: () => void
  /** The button that opened the dialog: focus goes back to it. */
  returnFocus?: RefObject<HTMLElement | null>
}

/** A note is required to verify a flagged record or a PEP (owner answer 11); otherwise optional. */
export function verifyNoteRequired(kyc: Pick<KycDetail, 'status' | 'pep'>): boolean {
  return kyc.status === 'flagged' || kyc.pep === true
}

/** What the verifier checked, as the card holds it: a line each, ticked when present. */
export function verifyChecklist(
  kyc: KycDetail,
  company: boolean,
): { label: string; value: string | null }[] {
  return [
    { label: company ? "Director's ID" : 'ID', value: idLine(kyc) },
    { label: 'Photo or scan of the ID', value: kyc.idScan ? 'Added' : null },
    ...(company
      ? [{ label: 'CAC certificate', value: kyc.cacCertificate ? 'Added' : null }]
      : [
          { label: 'Residential address', value: kyc.address },
          { label: 'Occupation', value: kyc.occupation },
        ]),
    { label: 'Source of funds', value: sourceText(kyc) },
    { label: 'Public office', value: pepText(kyc.pep) },
  ]
}

/**
 * Verify KYC (board BuyerProfile's decision row): the checklist, a note (required when the record
 * was flagged or the buyer holds public office), and **Verify KYC**. The server's refusals show
 * in place, in its words.
 */
export function VerifyDialog({ open, name, company, kyc, onClose, returnFocus }: Props) {
  const [note, setNote] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const decision = useKycDecision(name, kyc, onClose)
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const required = verifyNoteRequired(kyc)

  function confirm() {
    const text = note.trim()
    if (required && text.length < KYC_NOTE_MIN) {
      setProblem(
        kyc.status === 'flagged'
          ? 'Say what you checked to clear the flag'
          : 'Say which public role, and the checks you did',
      )
      return noteRef.current?.focus()
    }
    if (text !== '' && text.length < KYC_NOTE_MIN) {
      setProblem('Write a little more, or leave the note blank')
      return noteRef.current?.focus()
    }
    setProblem(null)
    void decision.decide('verified', text)
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={`Verify ${name}'s KYC?`}
      confirmLabel="Verify KYC"
      pending={decision.pending}
      returnFocus={returnFocus}
      initialFocus={required ? noteRef : undefined}
      onConfirm={confirm}
      extra={
        <div className="flex flex-col gap-4">
          <ul
            aria-label="What you checked"
            className="flex flex-col gap-1.5 rounded-lg border bg-muted/30 p-3"
          >
            {verifyChecklist(kyc, company).map((item) => (
              <li key={item.label} className="flex items-start gap-2 text-[13px]">
                {item.value ? (
                  <CheckIcon
                    aria-hidden
                    className="mt-0.5 size-4 shrink-0 text-status-emerald-fg"
                  />
                ) : (
                  <MinusIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                )}
                <span className="min-w-0">
                  <span className="text-muted-foreground">{item.label}: </span>
                  <span className="font-medium wrap-anywhere">{item.value ?? 'Not given'}</span>
                </span>
              </li>
            ))}
          </ul>
          <NoteField
            id="verify-note"
            label={required ? 'Note' : 'Note (optional)'}
            hint={
              required
                ? kyc.status === 'flagged'
                  ? 'Say what you checked to clear the flag.'
                  : 'Say which public role, and the extra checks you did.'
                : undefined
            }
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
      Check the details against the ID scan. Once verified, {name}'s sales can go ahead.
    </ConfirmDialog>
  )
}
