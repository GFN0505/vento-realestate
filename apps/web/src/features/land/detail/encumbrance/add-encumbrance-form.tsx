import type { ParcelDetail } from '@vento/shared'
import { EVIDENCE_REQUIRED } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import { LoaderCircleIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { useMe } from '@/features/preview/use-effective-permissions'
import { waitingForUploads } from '@/lib/upload/upload-item'
import { useFileUpload } from '@/lib/upload/use-file-upload'
import { useSheetGuard } from '@/lib/use-sheet-guard'
import { evidenceDropTitle, evidenceRequiredText, recordLabel } from '../../encumbrance-words'
import { LAND_COPY } from '../../land-words'
import { type Guard, SheetFooter } from '../../parcel-sheet/sheet-parts'
import { BlockSalesField } from './block-sales-field'
import { EncumbranceFields } from './encumbrance-fields'
import {
  addDefaults,
  blocksSales,
  type EncumbranceContext,
  type EncumbranceFormValues,
  encumbranceResolver,
  recordInput,
} from './encumbrance-values'
import { EvidenceField } from './evidence-field'
import { lastLawyer, rememberLawyer } from './lawyer-memory'
import { DiscardConfirm, focusFirstError } from './sheet-shell'
import { useRecordEncumbrance } from './use-record-encumbrance'

const FORM_ID = 'add-encumbrance-form'
const CONTEXT: EncumbranceContext = { mode: 'add' }

type Props = { parcel: ParcelDetail; guard: Guard; onClose: () => void }

/**
 * Type, who, when, the evidence (required, uploading as soon as it's picked) and whether it
 * blocks sales. Record saves it active and, for a blocking one, blocks sales at once.
 */
export function AddEncumbranceForm({ parcel, guard, onClose }: Props) {
  const online = useOnline()
  const me = useMe()
  const organizationId = me.organization?.id
  const owner = organizationId ? { organizationId, userId: me.user.id } : null
  const uploads = useFileUpload({ purpose: 'title_document' })
  const [defaults] = useState(() => addDefaults(lastLawyer(owner, parcel)))
  const form = useForm<EncumbranceFormValues, EncumbranceContext>({
    resolver: encumbranceResolver,
    context: CONTEXT,
    mode: 'onSubmit',
    reValidateMode: 'onBlur',
    defaultValues: defaults,
  })
  const [type, chosen] = useWatch({ control: form.control, name: ['type', 'blocksSales'] })
  const [checked, setChecked] = useState(false)
  const file = uploads.done[0]
  const save = useRecordEncumbrance(parcel.id, () => {
    guard.current = null
    leave.release()
    uploads.reset()
    onClose()
  })
  const evidenceError =
    save.refusal?.field === 'evidence'
      ? save.refusal.message
      : checked && !file && uploads.pendingCount === 0
        ? evidenceRequiredText(type, EVIDENCE_REQUIRED)
        : null

  // "Enter who holds the claim" was about the old type: a new type starts it fresh.
  useEffect(() => {
    if (type) form.clearErrors('claimant')
  }, [type, form])

  // A server refusal that belongs on a field lands there, with the cursor.
  const { refusal, clearRefusal } = save
  useEffect(() => {
    if (refusal && refusal.field !== 'evidence') {
      form.setError(refusal.field, { message: refusal.message }, { shouldFocus: true })
      clearRefusal()
    }
  }, [refusal, clearRefusal, form])

  const dirty = form.formState.isDirty || uploads.items.length > 0
  const leave = useSheetGuard(dirty)
  guard.current = dirty
    ? () => {
        leave.ask()
        return false
      }
    : null

  const submit = form.handleSubmit(
    async (values) => {
      setChecked(true)
      if (!file?.fileId) {
        if (uploads.pendingCount === 0) focusFirstError(FORM_ID)
        return
      }
      rememberLawyer(owner, values.lawyer)
      await save.record(recordInput(parcel.id, file.fileId, values))
    },
    () => {
      setChecked(true)
      focusFirstError(FORM_ID)
    },
  )

  const { pendingCount, failedCount } = uploads
  const blocked = save.pending || !online || pendingCount > 0 || failedCount > 0
  const action = type ? recordLabel(blocksSales({ type, blocksSales: chosen })) : 'Record'

  return (
    <>
      <form
        id={FORM_ID}
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
        className="flex flex-col gap-5"
      >
        <EncumbranceFields
          form={form}
          showType
          evidence={
            <EvidenceField
              uploads={uploads}
              label="Evidence"
              title={evidenceDropTitle(type)}
              error={evidenceError}
              disabled={!online}
            />
          }
        />
        <BlockSalesField form={form} />
      </form>
      <SheetFooter>
        <SaveErrorAlert error={save.error} />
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
            disabled={blocked}
            aria-busy={save.pending || undefined}
            className="max-md:h-11 max-md:flex-1"
          >
            {(save.pending || pendingCount > 0) && (
              <LoaderCircleIcon aria-hidden className="animate-spin" />
            )}
            {pendingCount > 0 ? waitingForUploads(pendingCount) : action}
          </Button>
        </div>
      </SheetFooter>
      <DiscardConfirm
        open={leave.asking}
        title="Discard this encumbrance?"
        body="It isn't recorded yet. The file you added won't be kept."
        onKeepEditing={leave.keepEditing}
        onDiscard={() => {
          guard.current = null
          leave.discard(onClose)
        }}
      />
    </>
  )
}
