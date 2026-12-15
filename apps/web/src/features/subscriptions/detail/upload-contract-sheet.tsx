import type { SubscriptionDetail } from '@vento/shared'
import { FileSignatureIcon, LoaderCircleIcon } from 'lucide-react'
import { useId, useRef } from 'react'
import { toast } from 'sonner'
import { FileDrop } from '@/components/file-drop'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Sheet } from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { type Guard, SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { SALES_TOAST } from '@/features/sales/sales-toast'
import { SheetFrame } from '@/features/team/sheet-frame'
import { useOnline } from '@/lib/connection'
import { failedUploadsLine, waitingForUploads } from '@/lib/upload/upload-item'
import { signedOnProblem, uploadedToast, uploadSubtitle } from './contract-words'
import { useUploadContract } from './use-upload-contract'

export type UploadContractSheetProps = {
  open: boolean
  s: SubscriptionDetail
  onClose: () => void
}

export const OFFLINE_LINE = "You're offline. Upload the contract once you're back online."

/**
 * Upload signed contract (row 148, side-sheet pattern; full screen on phones): the PDF by drag
 * or picker, the date it was signed and a note (both optional), its progress, then **Upload
 * contract**. Closing with a file or anything typed asks first, mid-upload included.
 */
export function UploadContractSheet({ open, s, onClose }: UploadContractSheetProps) {
  const guard: Guard = useRef(null)
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (next || (guard.current && !guard.current())) return
        onClose()
      }}
    >
      <SheetFrame
        lead={
          <span
            aria-hidden
            className="tile-gradient mb-2 flex size-11 items-center justify-center rounded-xl text-tile-icon"
          >
            <FileSignatureIcon className="size-5" strokeWidth={1.8} />
          </span>
        }
        title="Upload signed contract"
        description={uploadSubtitle(s)}
      >
        {open && <UploadForm s={s} guard={guard} onClose={onClose} />}
      </SheetFrame>
    </Sheet>
  )
}

function UploadForm({
  s,
  guard,
  onClose,
}: Omit<UploadContractSheetProps, 'open'> & { guard: Guard }) {
  const id = useId()
  const online = useOnline()
  const upload = useUploadContract(s)
  const discard = useDiscard(upload.dirty, guard, onClose)
  const { problems, uploads } = upload
  const { pendingCount, failedCount } = uploads

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    const added = await upload.submit()
    if (!added) {
      window.requestAnimationFrame(() => focusFirstProblem(id))
      return
    }
    discard.saved()
    toast.success(uploadedToast(added.versionNo), SALES_TOAST)
    onClose()
  }

  const blocked = upload.pending || !online || pendingCount > 0 || failedCount > 0
  return (
    <form id={id} noValidate onSubmit={submit} className="flex min-h-full flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <span className="font-medium text-sm">Signed contract</span>
        <FileDrop
          uploads={uploads}
          multiple={false}
          title="Drop the signed PDF here"
          hint="PDF, up to 25 MB. Scan every signed page into one file."
          disabled={!online || upload.pending}
          collapseWhenDone
          invalid={!!problems.file}
          onRefusedChange={(problem) => problem && upload.clearFileProblem()}
        />
        <FieldError id={`${id}-file-error`}>{problems.file}</FieldError>
      </div>
      <Field data-invalid={!!problems.signedOn}>
        <FieldLabel htmlFor={`${id}-signed`}>Signed on (optional)</FieldLabel>
        <Input
          id={`${id}-signed`}
          type="date"
          name="signed-on"
          min={s.subscribedOn}
          max={upload.today}
          value={upload.signedOn}
          onChange={(e) => upload.setSignedOn(e.target.value)}
          onBlur={(e) => {
            const problem = signedOnProblem(e.target.value, s.subscribedOn, upload.today)
            if (problem) upload.flag('signedOn', problem)
          }}
          aria-invalid={!!problems.signedOn}
          aria-describedby={`${id}-signed-hint ${id}-signed-error`}
          className="tabular-nums sm:w-48"
        />
        <FieldDescription id={`${id}-signed-hint`}>
          The day the buyer and the company signed, if you know it.
        </FieldDescription>
        <FieldError id={`${id}-signed-error`}>{problems.signedOn}</FieldError>
      </Field>
      <Field data-invalid={!!problems.note}>
        <FieldLabel htmlFor={`${id}-note`}>Note (optional)</FieldLabel>
        <Textarea
          id={`${id}-note`}
          name="note"
          rows={2}
          maxLength={300}
          value={upload.note}
          onChange={(e) => upload.setNote(e.target.value)}
          aria-invalid={!!problems.note}
          aria-describedby={`${id}-note-error`}
          placeholder="e.g. Witnessed at the Lekki office"
        />
        <FieldError id={`${id}-note-error`}>{problems.note}</FieldError>
      </Field>
      <SheetFooter>
        {problems.form && (
          <p role="alert" className="text-[13px] text-destructive">
            {problems.form}
          </p>
        )}
        {!online && (
          <p role="status" className="text-[13px] text-status-amber-fg">
            {OFFLINE_LINE}
          </p>
        )}
        {failedCount > 0 && (
          <p role="status" className="text-[13px] text-destructive">
            {failedUploadsLine(failedCount)}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={discard.cancel} className="max-md:h-11">
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={blocked}
            aria-busy={upload.pending || undefined}
            className="max-md:h-11 max-md:flex-1"
          >
            {(upload.pending || pendingCount > 0) && (
              <LoaderCircleIcon aria-hidden className="animate-spin" />
            )}
            {pendingCount > 0 ? waitingForUploads(pendingCount) : 'Upload contract'}
          </Button>
        </div>
      </SheetFooter>
      {discard.dialog}
    </form>
  )
}

/** The first field the person must fix; the file's own picker when it's the file. */
function focusFirstProblem(formId: string) {
  const form = document.getElementById(formId)
  const fileError = document.getElementById(`${formId}-file-error`)
  if (fileError?.textContent) {
    form?.querySelector<HTMLElement>('input[type="file"]')?.focus()
    return
  }
  form?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
}
