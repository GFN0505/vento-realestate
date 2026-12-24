import type { ProjectDetail } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { useOnline } from '@vento/ui/lib/connection'
import { hasFinePointer } from '@vento/ui/lib/pointer'
import { Button } from '@vento/ui/ui/button'
import { LoaderCircleIcon } from 'lucide-react'
import { useEffect } from 'react'
import { useForm } from 'react-hook-form'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { useCurrentEntity } from '@/features/entity/use-current-entity'
import { type Guard, SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { useSheetGuard } from '@/lib/use-sheet-guard'
import { PROJECTS_COPY } from '../project-words'
import { PhasesStep } from './phases-step'
import { ProjectFields } from './project-fields'
import {
  createInputFrom,
  DETAILS_FIELDS,
  newProjectValues,
  type ProjectFormValues,
  projectResolver,
  projectValues,
  updateInputFrom,
  withSuggestedDates,
} from './project-values'
import type { StartingParcel } from './starting-parcel'
import { useSaveProject } from './use-save-project'

export const PROJECT_FORM_ID = 'project-form'

type Props = {
  project: ProjectDetail | null
  parcel?: StartingParcel
  step: 1 | 2
  onStep: (step: 1 | 2) => void
  guard: Guard
  onClose: () => void
  onSaved?: (project: ProjectDetail) => void
}

/** The first field with a problem gets the cursor (excellence checklist). */
const focusFirstError = () =>
  window.requestAnimationFrame(() =>
    document.querySelector<HTMLElement>(`#${PROJECT_FORM_ID} [aria-invalid="true"]`)?.focus(),
  )

export function EditableProject({ project, parcel, step, onStep, guard, onClose, onSaved }: Props) {
  const entity = useCurrentEntity()
  const online = useOnline()
  const only = entity.options.length === 1 ? entity.options[0] : undefined
  // From a parcel's page: the parcel's company, when the viewer has it.
  const parcelCompany = entity.options.find((e) => e.id === parcel?.entityId)
  const preferred = parcelCompany ?? only
  const form = useForm<ProjectFormValues>({
    resolver: projectResolver,
    mode: 'onSubmit',
    defaultValues: project
      ? projectValues(project)
      : newProjectValues({
          entityId: parcelCompany?.id ?? entity.entity?.id ?? only?.id ?? '',
          state: '',
          parcel,
        }),
  })
  const dirty = form.formState.isDirty
  const leave = useSheetGuard(dirty)
  const save = useSaveProject(form, project, (saved) => {
    guard.current = null
    leave.release()
    onSaved?.(saved)
    if (project || !onSaved) onClose()
  })

  // The switcher's list may arrive after the sheet opened: pre-fill the company then.
  useEffect(() => {
    if (!project && preferred && form.getValues('entityId') === '') {
      form.setValue('entityId', preferred.id)
    }
  }, [project, preferred, form])

  guard.current = dirty
    ? () => {
        leave.ask()
        return false
      }
    : null

  async function next() {
    const ok = await form.trigger([...DETAILS_FIELDS])
    if (!ok) return focusFirstError()
    form.setValue('phases', withSuggestedDates(form.getValues()))
    onStep(2)
  }

  const submit = form.handleSubmit(
    async (values) => {
      if (project) await save.save(updateInputFrom(project, values, form.formState.dirtyFields))
      else await save.create(createInputFrom(values))
    },
    (errors) => {
      // A problem on step 1 while on step 2 (e.g. the server's name check) goes back to it.
      if (step === 2 && DETAILS_FIELDS.some((f) => errors[f])) onStep(1)
      focusFirstError()
    },
  )

  const creating = !project
  const primary = creating && step === 1 ? 'Next' : creating ? 'Create project' : 'Save project'
  return (
    <>
      <form
        id={PROJECT_FORM_ID}
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          if (creating && step === 1) void next()
          else void submit()
        }}
        className="flex flex-col gap-5"
      >
        {step === 1 || !creating ? (
          <ProjectFields
            form={form}
            project={project}
            autoFocusName={creating && hasFinePointer()}
          />
        ) : (
          <PhasesStep form={form} />
        )}
      </form>
      <SheetFooter>
        <SaveErrorAlert error={save.error} />
        {!online && (
          <p role="status" className="text-[13px] text-status-amber-fg">
            {PROJECTS_COPY.offline}
          </p>
        )}
        <div className="flex items-center gap-2">
          {creating && step === 2 && (
            <Button variant="ghost" onClick={() => onStep(1)} className="max-md:h-11">
              Back
            </Button>
          )}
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
            form={PROJECT_FORM_ID}
            disabled={save.pending || !online || (!creating && !dirty)}
            aria-busy={save.pending || undefined}
            className="max-md:h-11 max-md:flex-1"
          >
            {save.pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            {primary}
          </Button>
        </div>
      </SheetFooter>
      <ConfirmDialog
        open={leave.asking}
        onOpenChange={(open) => !open && leave.keepEditing()}
        title="Discard your changes?"
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        onConfirm={() => {
          guard.current = null
          leave.discard(onClose)
        }}
      >
        {creating
          ? "This project isn't created yet."
          : "Your changes to this project aren't saved yet."}
      </ConfirmDialog>
    </>
  )
}
