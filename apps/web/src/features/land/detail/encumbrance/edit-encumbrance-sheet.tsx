import type { Encumbrance, ParcelDetail } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { Alert, AlertDescription } from '@vento/ui/ui/alert'
import { Button } from '@vento/ui/ui/button'
import { CircleAlertIcon, FileTextIcon, LoaderCircleIcon, PencilIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useForm } from 'react-hook-form'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { useSheetGuard } from '@/lib/use-sheet-guard'
import { ENCUMBRANCE_COPY, encumbranceTitle } from '../../encumbrance-words'
import { LAND_COPY } from '../../land-words'
import { type Guard, SheetFooter } from '../../parcel-sheet/sheet-parts'
import { EncumbranceFields } from './encumbrance-fields'
import {
  type EncumbranceContext,
  type EncumbranceFormValues,
  editDefaults,
  encumbranceResolver,
  hasChanges,
  updateInput,
} from './encumbrance-values'
import { DiscardConfirm, EncumbranceSheetShell, focusFirstError } from './sheet-shell'
import { useUpdateEncumbrance } from './use-record-encumbrance'

const FORM_ID = 'edit-encumbrance-form'
const CONTEXT: EncumbranceContext = { mode: 'edit' }

type Props = {
  open: boolean
  parcel: ParcelDetail
  encumbrance: Encumbrance | undefined
  onClose: () => void
}

/**
 * Edit encumbrance (`pattern`: the Add sheet without Type, the block choice or the evidence,
 * which are fixed once recorded). `?sheet=encumbrance-edit&enc=<id>`.
 */
export function EditEncumbranceSheet({ open, parcel, encumbrance, onClose }: Props) {
  const enc = encumbrance?.status === 'active' ? encumbrance : undefined
  return (
    <EncumbranceSheetShell
      open={open && enc !== undefined}
      title={ENCUMBRANCE_COPY.edit}
      description={enc ? `${encumbranceTitle(enc.type, enc.reference)} · ${parcel.name}` : ''}
      icon={PencilIcon}
      onClose={onClose}
    >
      {({ key, guard }) =>
        enc && (
          <EditForm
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

function EditForm({
  parcel,
  enc,
  guard,
  onClose,
}: {
  parcel: ParcelDetail
  enc: Encumbrance
  guard: Guard
  onClose: () => void
}) {
  const online = useOnline()
  const [before] = useState(() => editDefaults(enc))
  const form = useForm<EncumbranceFormValues, EncumbranceContext>({
    resolver: encumbranceResolver,
    context: CONTEXT,
    mode: 'onSubmit',
    reValidateMode: 'onBlur',
    defaultValues: before,
  })
  const save = useUpdateEncumbrance(parcel.id, enc, () => {
    guard.current = null
    leave.release()
    onClose()
  })
  const { refusal, clearRefusal } = save
  useEffect(() => {
    if (refusal && refusal.field !== 'evidence') {
      form.setError(refusal.field, { message: refusal.message }, { shouldFocus: true })
      clearRefusal()
    }
  }, [refusal, clearRefusal, form])

  const dirty = form.formState.isDirty
  const leave = useSheetGuard(dirty)
  guard.current = dirty
    ? () => {
        leave.ask()
        return false
      }
    : null
  // While clearing waits the details are locked (the server refuses too).
  const locked = enc.pendingClear !== null

  const submit = form.handleSubmit(
    async (values) => {
      if (!hasChanges(values, before)) return onClose()
      await save.update(updateInput(enc, save.expectedVersion, values, before))
    },
    () => focusFirstError(FORM_ID),
  )

  return (
    <>
      {locked && (
        <Alert variant="warning">
          <CircleAlertIcon aria-hidden />
          <AlertDescription>{ENCUMBRANCE_COPY.editLocked}</AlertDescription>
        </Alert>
      )}
      <form
        id={FORM_ID}
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
        className="flex flex-col gap-5"
      >
        <fieldset disabled={locked} className="contents">
          <EncumbranceFields
            form={form}
            showType={false}
            evidence={
              enc.evidence && (
                <div className="flex flex-col gap-1.5">
                  <span className="font-semibold text-sm">Evidence</span>
                  <p className="flex items-center gap-2 rounded-[10px] border px-3 py-2.5 text-[13px]">
                    <FileTextIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 truncate">
                      {enc.evidence.name} (v{enc.evidence.version.versionNo})
                    </span>
                  </p>
                  <p className="text-muted-foreground text-xs">{ENCUMBRANCE_COPY.betterCopy}</p>
                </div>
              )
            }
          />
        </fieldset>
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
            disabled={save.pending || !online || locked}
            aria-busy={save.pending || undefined}
            className="max-md:h-11 max-md:flex-1"
          >
            {save.pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            {ENCUMBRANCE_COPY.saveChanges}
          </Button>
        </div>
      </SheetFooter>
      <DiscardConfirm
        open={leave.asking}
        title="Discard your changes?"
        body="Your changes to this encumbrance aren't saved yet."
        onKeepEditing={leave.keepEditing}
        onDiscard={() => {
          guard.current = null
          leave.discard(onClose)
        }}
      />
    </>
  )
}
