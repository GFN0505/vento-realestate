import { useQueryClient } from '@tanstack/react-query'
import { type MilestoneRow, PHASE_LABELS, type ProjectDetail } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { NativeSelect } from '@vento/ui/components/native-select'
import { useOnline } from '@vento/ui/lib/connection'
import { formatDate } from '@vento/ui/lib/format'
import { hasFinePointer } from '@vento/ui/lib/pointer'
import { Button } from '@vento/ui/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Input } from '@vento/ui/ui/input'
import { LoaderCircleIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { toast } from 'sonner'
import { type Guard, SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { client } from '@/lib/orpc'
import { refreshProject } from '../projects-queries'
import { MilestoneDone } from './milestone-done'
import {
  afterHandover,
  baselineLocked,
  createInput,
  type FieldProblems,
  milestoneFields,
  updateInput,
} from './milestone-values'
import { rebaseFields } from './progress-values'
import { SaveProblem } from './save-problem'
import { useDiscard } from './use-discard'
import { useProjectSave } from './use-project-save'

type Props = {
  project: ProjectDetail
  milestone: MilestoneRow | null
  guard: Guard
  onClose: () => void
}

/**
 * Add / edit milestone (pattern: side sheet): name, phase, planned date (the baseline, read-only
 * after planning: "Move the forecast date instead"), forecast date when editing; then Mark done
 * or Reopen, and Remove while planning. Works on the project as opened (see ProgressForm), so
 * only the fields the person changed are sent, and Check the latest moves that baseline on.
 */
export function MilestoneForm({ project, milestone: opened, guard, onClose }: Props) {
  const id = useId()
  const queryClient = useQueryClient()
  const online = useOnline()
  const [base, setBase] = useState(project)
  const milestone = opened ? (base.milestones.find((m) => m.id === opened.id) ?? opened) : null
  const initial = milestoneFields(base, milestone)
  const [fields, setFields] = useState(initial)
  const [problems, setProblems] = useState<FieldProblems>({})
  const [removing, setRemoving] = useState(false)
  const save = useProjectSave(base.id)
  const pending = save.pending
  const dirty = JSON.stringify(fields) !== JSON.stringify(initial)
  const discard = useDiscard(dirty, guard, onClose)
  const locked = milestone !== null && baselineLocked(base)
  const done = milestone?.doneOn != null
  const set = (patch: Partial<typeof fields>) => setFields((f) => ({ ...f, ...patch }))

  const onLatest = (latest: ProjectDetail) => {
    const next = milestone ? (latest.milestones.find((m) => m.id === milestone.id) ?? null) : null
    setFields((f) => rebaseFields(initial, f, milestoneFields(latest, next ?? milestone)))
    setBase(latest)
  }

  const send = (call: () => Promise<ProjectDetail>, text: string) =>
    void save.run(call, (saved) => {
      refreshProject(queryClient, saved)
      toast.success(text)
      discard.saved()
      onClose()
    })

  function submit() {
    const parsed = milestone ? updateInput(base, milestone, fields) : createInput(base, fields)
    if (!parsed.ok) {
      setProblems(parsed.problems)
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>(`#${CSS.escape(id)} [aria-invalid="true"]`)?.focus(),
      )
      return
    }
    setProblems({})
    send(
      () =>
        'projectId' in parsed.input
          ? client.projects.milestones.create(parsed.input)
          : client.projects.milestones.update(parsed.input),
      milestone ? 'Milestone saved' : 'Milestone added',
    )
  }

  return (
    <>
      <form
        id={id}
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
        className="flex flex-col gap-4"
      >
        <Field data-invalid={!!problems.name}>
          <FieldLabel htmlFor={`${id}-name`}>Milestone</FieldLabel>
          <Input
            id={`${id}-name`}
            value={fields.name}
            disabled={done}
            autoFocus={!milestone && hasFinePointer()}
            autoComplete="off"
            placeholder="Roof slab · Block C"
            aria-invalid={!!problems.name}
            onChange={(e) => set({ name: e.target.value })}
          />
          <FieldError>{problems.name}</FieldError>
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-phase`}>Phase</FieldLabel>
          <NativeSelect
            id={`${id}-phase`}
            value={fields.phaseId}
            disabled={done}
            onChange={(e) => set({ phaseId: e.target.value })}
          >
            {base.phases.map((p) => (
              <option key={p.id} value={p.id}>
                {PHASE_LABELS[p.phase]}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <div className={milestone ? 'grid gap-4 sm:grid-cols-2 sm:gap-3.5' : 'grid gap-4'}>
          <Field data-invalid={!!problems.plannedOn}>
            <FieldLabel htmlFor={`${id}-planned`}>Planned date</FieldLabel>
            <Input
              id={`${id}-planned`}
              type="date"
              value={fields.plannedOn}
              readOnly={locked || done}
              min={base.plannedStartOn ?? undefined}
              max={base.plannedHandoverOn ?? undefined}
              aria-invalid={!!problems.plannedOn}
              className="tabular-nums read-only:bg-muted"
              onChange={(e) => set({ plannedOn: e.target.value })}
            />
            {locked && !done && (
              <FieldDescription>Move the forecast date instead.</FieldDescription>
            )}
            <FieldError>{problems.plannedOn}</FieldError>
          </Field>
          {/* A new milestone's forecast is its planned date; it moves once there's a plan. */}
          {milestone && (
            <Field data-invalid={!!problems.forecastOn}>
              <FieldLabel htmlFor={`${id}-forecast`}>Forecast date</FieldLabel>
              <Input
                id={`${id}-forecast`}
                type="date"
                value={fields.forecastOn || fields.plannedOn}
                disabled={done}
                aria-invalid={!!problems.forecastOn}
                className="tabular-nums"
                onChange={(e) => set({ forecastOn: e.target.value })}
              />
              {afterHandover(base, fields.forecastOn) && base.plannedHandoverOn && (
                <FieldDescription className="text-status-amber-fg">
                  Forecast is after the planned handover ({formatDate(base.plannedHandoverOn)})
                </FieldDescription>
              )}
              <FieldError>{problems.forecastOn}</FieldError>
            </Field>
          )}
        </div>
        {milestone && (
          <MilestoneDone
            project={base}
            milestone={milestone}
            onLatest={onLatest}
            onDone={() => {
              discard.saved()
              onClose()
            }}
          />
        )}
        <SheetFooter>
          <SaveProblem save={save} onLatest={onLatest} />
          <div className="flex items-center gap-2">
            {milestone && base.status === 'planning' && !done && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => setRemoving(true)}
                className="text-destructive max-md:h-11"
              >
                Remove
              </Button>
            )}
            <span className="flex-1" />
            <Button type="button" variant="ghost" onClick={discard.cancel} className="max-md:h-11">
              Cancel
            </Button>
            {!done && (
              <Button
                type="submit"
                disabled={pending || save.checking || !online || (milestone !== null && !dirty)}
                className="max-md:h-11 max-md:flex-1"
              >
                {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
                {milestone ? 'Save milestone' : 'Add milestone'}
              </Button>
            )}
          </div>
        </SheetFooter>
      </form>
      {discard.dialog}
      {milestone && (
        <ConfirmDialog
          open={removing}
          onOpenChange={setRemoving}
          title={`Remove ${milestone.name}?`}
          confirmLabel="Remove milestone"
          destructive
          pending={pending}
          onConfirm={() =>
            send(
              () =>
                client.projects.milestones.remove({
                  id: milestone.id,
                  expectedPlanVersion: base.planVersion,
                }),
              'Milestone removed',
            )
          }
        >
          It leaves the plan. The project's history keeps a record of it.
        </ConfirmDialog>
      )}
    </>
  )
}
