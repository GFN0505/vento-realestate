import { useQueryClient } from '@tanstack/react-query'
import { registrationBodyName, type VendorDetail } from '@vento/shared'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection, useOnline } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { todayInLagos } from '@vento/ui/lib/format'
import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Button } from '@vento/ui/ui/button'
import { FieldError } from '@vento/ui/ui/field'
import { Sheet } from '@vento/ui/ui/sheet'
import { LoaderCircleIcon } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { FileDrop } from '@/components/file-drop'
import { type Guard, SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { client } from '@/lib/orpc'
import { waitingForUploads } from '@/lib/upload/upload-item'
import { useFileUpload } from '@/lib/upload/use-file-upload'
import { focusField } from './focus-problem'
import { focusOnOpen } from './open-focus'
import { RegistrationFieldsView } from './registration-fields'
import {
  blankRegistration,
  REGISTRATION_FIELD_ORDER,
  type RegistrationFields,
  type RegistrationProblems,
  registrationInput,
} from './registration-values'
import type { RegistrationSheetProps } from './vendor-sheets-lazy'
import { invalidateVendors, vendorQuery } from './vendors-queries'

/**
 * Add registration (pattern: side sheet, `?sheet=registration`): body, number, expiry and the
 * certificate. A renewal (`&renew=`) starts on the body it renews; the old one stays in the
 * history. Rows are never edited: a wrong one is removed with a reason.
 */
export function RegistrationSheet({ open, vendor, renewId, onClose }: RegistrationSheetProps) {
  const height = useVisualViewportHeight(open)
  const guard: Guard = useRef(null)
  const renewing = renewId ? (vendor.registrations.find((r) => r.id === renewId) ?? null) : null
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (next || (guard.current && !guard.current())) return
        onClose()
      }}
    >
      <SheetFrame
        height={height}
        onOpenAutoFocus={focusOnOpen("input[id$='-number']")}
        title={renewing ? 'Add renewed certificate' : 'Add registration'}
        description={
          renewing
            ? 'Add the renewed certificate. The old one stays in the history.'
            : `A professional registration for ${vendor.name}, with its certificate`
        }
      >
        {open && (
          <RegistrationForm
            key={renewId ?? 'new'}
            vendorId={vendor.id}
            renewing={renewing}
            guard={guard}
            onClose={onClose}
          />
        )}
      </SheetFrame>
    </Sheet>
  )
}

type FormProps = {
  vendorId: string
  renewing: RegistrationSheetProps['vendor']['registrations'][number] | null
  guard: Guard
  onClose: () => void
}

function RegistrationForm({ vendorId, renewing, guard, onClose }: FormProps) {
  const id = useId()
  const queryClient = useQueryClient()
  const online = useOnline()
  const uploads = useFileUpload({ purpose: 'vendor_certificate' })
  const [initial] = useState(() => blankRegistration(renewing))
  const [fields, setFields] = useState<RegistrationFields>(initial)
  const [problems, setProblems] = useState<RegistrationProblems>({})
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState(false)
  const dirty = JSON.stringify(fields) !== JSON.stringify(initial) || uploads.items.length > 0
  const discard = useDiscard(dirty, guard, onClose)
  const set = (patch: Partial<RegistrationFields>) => setFields((f) => ({ ...f, ...patch }))
  const file = uploads.done[0]?.fileId ?? null
  const today = todayInLagos()
  const expiredAlready = fields.expiresOn !== '' && fields.expiresOn < today

  function show(next: RegistrationProblems) {
    setProblems(next)
    const first = REGISTRATION_FIELD_ORDER.find((k) => next[k])
    if (first) focusField(id, first)
  }

  function done(saved: VendorDetail, body: string) {
    queryClient.setQueryData(vendorQuery(saved.id).queryKey, saved)
    invalidateVendors(queryClient)
    discard.saved()
    uploads.reset()
    toast.success(`${body} registration added`)
    onClose()
  }

  /**
   * The certificate wasn't usable. A save that went through but whose answer was lost (a retry
   * after a dropped connection) already holds it: then it's done. Otherwise the upload is gone
   * and the server's words go on the certificate, so it can be added again.
   */
  async function certificateRefused(caught: unknown, fileId: string, body: string) {
    const latest = await client.projects.vendors.get({ id: vendorId }).catch(() => null)
    if (latest?.registrations.some((r) => r.certificateFileId === fileId)) {
      return done(latest, body)
    }
    uploads.reset()
    show({
      certificate: caught instanceof Error ? caught.message : 'Upload the certificate again.',
    })
  }

  async function submit() {
    const checked = registrationInput(vendorId, fields, file)
    if (!checked.ok) return show(checked.problems)
    setProblems({})
    setError(null)
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setPending(true)
    const body = registrationBodyName(checked.input.body, checked.input.bodyOther ?? null)
    try {
      done(await client.projects.vendors.addRegistration(checked.input), body)
    } catch (caught) {
      const reason = errorReason(caught)
      if (reason === 'file_unavailable')
        await certificateRefused(caught, checked.input.certificateFileId, body)
      else if (reason === 'body_other_needed') {
        // Never invisible: on the body's name when Other is picked, else on Body itself.
        const words = caught instanceof Error ? caught.message : 'Name the body, e.g. NIOB.'
        show(fields.body === 'other' ? { bodyOther: words } : { body: words })
      } else setError(caught)
    } finally {
      setPending(false)
    }
  }

  const { pendingCount } = uploads
  return (
    <>
      <form
        id={id}
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
        className="flex flex-1 flex-col gap-5"
      >
        <RegistrationFieldsView
          id={id}
          fields={fields}
          set={set}
          problems={problems}
          expiredAlready={expiredAlready}
        />
        <div
          id={`${id}-certificate`}
          tabIndex={-1}
          className="flex flex-col gap-1.5 outline-hidden"
        >
          <span className="font-semibold text-[13px]">Certificate</span>
          <FileDrop
            uploads={uploads}
            title="Drop the certificate here, or choose a file"
            hint="A PDF or a photo, up to 25 MB."
            multiple={false}
            takePhoto
            disabled={!online}
          />
          <FieldError role="alert">{problems.certificate}</FieldError>
        </div>
        <SheetFooter>
          <SaveErrorAlert error={error} />
          {!online && <p className="text-sm text-muted-foreground">{OFFLINE_SAVE_ERROR}</p>}
          <div className="flex items-center justify-end gap-2">
            <Button type="button" variant="ghost" onClick={discard.cancel} className="max-md:h-11">
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={pending || !online || pendingCount > 0 || uploads.failedCount > 0}
              aria-busy={pending || undefined}
              className="max-md:h-11 max-md:flex-1"
            >
              {(pending || pendingCount > 0) && (
                <LoaderCircleIcon aria-hidden className="animate-spin" />
              )}
              {pendingCount > 0 ? waitingForUploads(pendingCount) : 'Save registration'}
            </Button>
          </div>
        </SheetFooter>
      </form>
      {discard.dialog}
    </>
  )
}
