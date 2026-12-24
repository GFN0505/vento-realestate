import {
  APPROVAL_TEXT_MAX,
  CLEARANCE_EVIDENCE_REQUIRED,
  type Encumbrance,
  type ParcelDetail,
  requestClearInput,
} from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { formatDate, todayInLagos } from '@vento/ui/lib/format'
import { Button } from '@vento/ui/ui/button'
import { ShieldCheckIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { SendForApprovalSheet } from '@/features/approvals/send/send-for-approval-sheet'
import { waitingForUploads } from '@/lib/upload/upload-item'
import { useFileUpload } from '@/lib/upload/use-file-upload'
import { useSheetGuard } from '@/lib/use-sheet-guard'
import { ENCUMBRANCE_COPY, encumbranceTitle } from '../../encumbrance-words'
import { LAND_COPY } from '../../land-words'
import { type Guard, SheetFooter } from '../../parcel-sheet/sheet-parts'
import { ClearApprovers, ClearDateAndNote, ClearingWhat, type ClearValues } from './clear-fields'
import { EvidenceField } from './evidence-field'
import { DiscardConfirm, EncumbranceSheetShell, focusFirstError, SheetIcon } from './sheet-shell'
import { useRequestClear } from './use-request-clear'

const FORM_ID = 'clear-encumbrance-form'

type Props = {
  open: boolean
  parcel: ParcelDetail
  encumbrance: Encumbrance | undefined
  onClose: () => void
}

/**
 * Clear encumbrance (board EncumbranceClear): what's being cleared, when, the evidence and a
 * note, and who approves. **Send for approval** asks *Why?* in the shared sheet; nothing unblocks
 * until the last approval. `?sheet=clear&enc=<id>`.
 */
export function ClearEncumbranceSheet({ open, parcel, encumbrance, onClose }: Props) {
  // Cleared, or a request already waits: the card shows that instead.
  const enc =
    encumbrance?.status === 'active' && !encumbrance.pendingClear ? encumbrance : undefined
  return (
    <EncumbranceSheetShell
      open={open && enc !== undefined}
      title={ENCUMBRANCE_COPY.clearTitle}
      description={`${parcel.name} · nothing changes until it's approved`}
      icon={ShieldCheckIcon}
      onClose={onClose}
    >
      {({ key, guard }) =>
        enc && (
          <ClearForm
            key={`${key}:${enc.id}`}
            parcel={parcel}
            enc={enc}
            guard={guard}
            onClose={onClose}
          />
        )
      }
    </EncumbranceSheetShell>
  )
}

type FormProps = { parcel: ParcelDetail; enc: Encumbrance; guard: Guard; onClose: () => void }

function ClearForm({ parcel, enc, guard, onClose }: FormProps) {
  const online = useOnline()
  const uploads = useFileUpload({ purpose: 'title_document' })
  const [values, setValues] = useState<ClearValues>({ clearedOn: todayInLagos(), note: '' })
  const [checked, setChecked] = useState(false)
  const [noteChecked, setNoteChecked] = useState(false)
  const [sending, setSending] = useState(false)
  const [refused, setRefused] = useState<Partial<Record<keyof ClearValues, string>>>({})
  const request = useRequestClear(parcel.id, enc, () => {
    guard.current = null
    leave.release()
    uploads.reset()
    setSending(false)
    onClose()
  })
  const file = uploads.done[0]
  const errors = {
    ...dateProblem(values.clearedOn, enc.servedOn, checked),
    ...noteProblem(values.note, checked || noteChecked),
    ...refused,
  }
  const evidenceError =
    request.refusal?.field === 'evidence'
      ? request.refusal.message
      : checked && !file && uploads.pendingCount === 0
        ? CLEARANCE_EVIDENCE_REQUIRED
        : null

  // A refusal about the date or the file closes the send sheet and lands on its field.
  const { refusal } = request
  useEffect(() => {
    if (!refusal) return
    setSending(false)
    if (refusal.field === 'clearedOn') setRefused({ clearedOn: refusal.message })
    focusFirstError(FORM_ID)
  }, [refusal])

  const dirty =
    values.note !== '' || values.clearedOn !== todayInLagos() || uploads.items.length > 0
  const leave = useSheetGuard(dirty)
  guard.current = dirty
    ? () => {
        leave.ask()
        return false
      }
    : null

  function next() {
    setChecked(true)
    const problems = {
      ...dateProblem(values.clearedOn, enc.servedOn, true),
      ...noteProblem(values.note, true),
    }
    if (Object.keys(problems).length > 0 || !file) {
      if (uploads.pendingCount === 0) focusFirstError(FORM_ID)
      return
    }
    request.clearError()
    setSending(true)
  }

  const { pendingCount, failedCount } = uploads
  const disabled =
    request.pending || !online || pendingCount > 0 || failedCount > 0 || request.blocked !== null

  return (
    <>
      <ClearingWhat enc={enc} />
      <form
        id={FORM_ID}
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          next()
        }}
        className="flex flex-col gap-5"
      >
        <ClearDateAndNote
          enc={enc}
          values={values}
          errors={errors}
          onChange={(patch) => {
            setValues((prev) => ({ ...prev, ...patch }))
            if (patch.clearedOn !== undefined) setRefused({})
          }}
          onNoteBlur={() => setNoteChecked(true)}
        />
        <EvidenceField
          uploads={uploads}
          label="Evidence of clearance"
          title="Drop the withdrawal, discharge or court ruling here"
          error={evidenceError}
          disabled={!online}
        />
      </form>
      <ClearApprovers
        loading={request.preview.isPending}
        chain={request.chain}
        blocked={request.blocked}
        blocksSales={enc.blocksSales}
      />
      <SheetFooter>
        {!sending && <SaveErrorAlert error={request.error} />}
        {!online && (
          <p role="status" className="text-[13px] text-status-amber-fg">
            {LAND_COPY.offline}
          </p>
        )}
        <div className="flex items-center gap-2">
          <span className="flex-1" />
          <Button
            variant="ghost"
            onClick={() => (dirty ? leave.ask() : onClose())}
            className="max-md:h-11"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            form={FORM_ID}
            disabled={disabled}
            className="max-md:h-11 max-md:flex-1"
          >
            {pendingCount > 0 ? waitingForUploads(pendingCount) : ENCUMBRANCE_COPY.sendForApproval}
          </Button>
        </div>
      </SheetFooter>
      <SendForApprovalSheet
        open={sending}
        onOpenChange={setSending}
        lead={<SheetIcon icon={ShieldCheckIcon} />}
        // What they wrote in Note is usually the why too; they can change it.
        initialReason={values.note.trim().slice(0, APPROVAL_TEXT_MAX)}
        summary={<ClearSummary enc={enc} values={values} fileName={file?.name ?? null} />}
        chain={request.chain}
        blocked={request.blocked}
        pending={request.pending}
        error={request.error}
        onSend={(reason) =>
          void request.send({
            clearedOn: values.clearedOn,
            note: values.note,
            evidence: { fileId: file?.fileId ?? '' },
            reason,
          })
        }
      />
      <DiscardConfirm
        open={leave.asking}
        title="Discard this request?"
        body="Nothing is sent yet. The file you added won't be kept."
        onKeepEditing={leave.keepEditing}
        onDiscard={() => {
          guard.current = null
          leave.discard(onClose)
        }}
      />
    </>
  )
}

function dateProblem(clearedOn: string, servedOn: string, checked: boolean) {
  if (!checked) return {}
  if (!clearedOn) return { clearedOn: 'Enter the date it was cleared' }
  if (clearedOn > todayInLagos()) return { clearedOn: 'Enter a date on or before today.' }
  if (clearedOn < servedOn) {
    return { clearedOn: `Enter a date on or after ${formatDate(servedOn)}, when it was served.` }
  }
  return {}
}

/** The Note against the shared schema (length, hidden characters), on blur and on Next. */
function noteProblem(note: string, checked: boolean): { note?: string } {
  if (!checked) return {}
  const parsed = requestClearInput.shape.note.safeParse(note)
  return parsed.success ? {} : { note: parsed.error.issues[0]?.message ?? 'Check the note' }
}

/** The send sheet's summary: what's cleared, when, with what, and what happens to sales. */
function ClearSummary({
  enc,
  values,
  fileName,
}: {
  enc: Encumbrance
  values: ClearValues
  fileName: string | null
}) {
  return (
    <>
      <p className="font-semibold">Clear {encumbranceTitle(enc.type, enc.reference)}</p>
      <ul className="flex list-disc flex-col gap-1 pl-5 text-muted-foreground">
        <li>Cleared on {formatDate(values.clearedOn)}</li>
        {fileName && <li className="wrap-anywhere">Evidence: {fileName}</li>}
        {values.note.trim() && <li className="wrap-anywhere">Note: {values.note.trim()}</li>}
        {enc.blocksSales && <li>Sales unblock once it's approved, if nothing else blocks</li>}
      </ul>
    </>
  )
}
