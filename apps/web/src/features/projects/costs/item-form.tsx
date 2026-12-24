import { useQueryClient } from '@tanstack/react-query'
import type { BoqItemRow, BoqPendingChange, ProjectDetail } from '@vento/shared'
import { isNotFound } from '@vento/ui/lib/error-data'
import { useId, useState } from 'react'
import { toast } from 'sonner'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { client } from '@/lib/orpc'
import { can } from '@/lib/permissions'
import { useDiscard } from '../detail/use-discard'
import { boqItemQuery, invalidateCosts } from './costs-queries'
import { ItemApproval, ItemWaiting } from './item-approval'
import { afterRemove } from './item-changes'
import { ItemFieldset } from './item-fields'
import { ItemFormFooter, type Pressed } from './item-form-footer'
import { addGate, editGate, removeGate } from './item-gates'
import {
  addInput,
  blankFields,
  type FieldProblems,
  type ItemFields,
  itemFields,
  rebaseFields,
  sameFields,
  updateInput,
} from './item-values'
import { useItemSave } from './use-item-save'

type Props = {
  project: ProjectDetail
  item: BoqItemRow | null
  defaultPhaseId: string | undefined
  canEdit: boolean
  /** A change to this item waiting for approval (decision 0038): the item can't change meanwhile. */
  waiting?: BoqPendingChange
  guard: Guard
  onClose: () => void
}

/** A new item goes in the chip's phase, else the phase the work is in, else the first. */
function startPhase(project: ProjectDetail, chip: string | undefined): string {
  const pick =
    project.phases.find((p) => p.id === chip) ??
    project.phases.find((p) => p.phase === project.currentPhase)
  return (pick ?? project.phases[0])?.id ?? ''
}

/** "Cement 42.5R is priced per bag; this item is in tonnes." before the server says it. */
function unitProblem(f: ItemFields): string | undefined {
  const m = f.material
  if (!m || !f.unit.trim() || m.unit.toLowerCase() === f.unit.trim().toLowerCase()) return undefined
  return `${m.name} is priced per ${m.unit}; this item is in ${f.unit.trim()}. Change the unit or choose another material.`
}

export function ItemForm({
  project,
  item,
  defaultPhaseId,
  canEdit,
  waiting,
  guard,
  onClose,
}: Props) {
  const id = useId()
  const queryClient = useQueryClient()
  const canCreateMaterial = can(useEffectiveAccess().permissions, 'projects', 'create')
  const [base, setBase] = useState(item)
  const [initial, setInitial] = useState(() =>
    item ? itemFields(item) : blankFields(startPhase(project, defaultPhaseId)),
  )
  const [fields, setFields] = useState(initial)
  const [problems, setProblems] = useState<FieldProblems>({})
  const [resets, setResets] = useState(0)
  const [pressed, setPressed] = useState<Pressed>('save')
  const save = useItemSave(project.id)
  const dirty = !sameFields(fields, initial)
  const discard = useDiscard(dirty, guard, onClose, 'item')
  const set = (patch: Partial<ItemFields>) => setFields((f) => ({ ...f, ...patch }))
  const focus = (selector: string) =>
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(`#${CSS.escape(id)} ${selector}`)?.focus(),
    )

  function submit(another: boolean) {
    setPressed(another ? 'another' : 'save')
    const parsed = base ? updateInput(base, initial, fields) : addInput(project.id, fields)
    const unit = unitProblem(fields)
    if (!parsed.ok || unit) {
      setProblems({ ...(parsed.ok ? {} : parsed.problems), ...(unit && { material: unit }) })
      focus('[aria-invalid="true"]')
      return
    }
    setProblems({})
    const input = parsed.input
    // Made once per press, so a retried send finds the request already waiting.
    const changeId = crypto.randomUUID()
    void save.run(
      (reason) =>
        'projectId' in input
          ? client.projects.boq.addItem({ ...input, changeId, ...(reason && { reason }) })
          : client.projects.boq.updateItem({ ...input, ...(reason && { reason }) }),
      (saved) => {
        // A change sent for approval (decision 0038) has no new item to cache yet.
        if (saved.item) queryClient.setQueryData(boqItemQuery(saved.item.id).queryKey, saved.item)
        invalidateCosts(queryClient, project.id)
        toast.success(saved.waiting?.notice ?? (base ? 'Item saved' : 'Item added'))
        if (another) {
          // Save and add another: same phase and bill section, the rest fresh.
          const next = blankFields(fields.phaseId, fields.section)
          setInitial(next)
          setFields(next)
          setResets((n) => n + 1)
          focus('[name="description"]')
          return
        }
        discard.saved()
        onClose()
      },
      'projectId' in input ? addGate(project, input) : base && editGate(project, base, input),
    )
  }

  async function checkLatest() {
    if (!base) return
    await save.checkLatest(async () => {
      // By id, unfiltered: an item someone moved to another phase or page is still found (C4).
      const latest = await client.projects.boq.getItem({ id: base.id }).catch((error: unknown) => {
        if (isNotFound(error)) return null
        throw error
      })
      if (!latest) return false
      queryClient.setQueryData(boqItemQuery(latest.id).queryKey, latest)
      const next = itemFields(latest)
      setFields((f) => rebaseFields(initial, f, next))
      setInitial(next)
      setBase(latest)
      return true
    })
  }

  function remove() {
    if (!base) return
    setPressed('remove')
    void save.run(
      (reason) =>
        client.projects.boq.removeItem({
          id: base.id,
          expectedVersion: base.version,
          ...(reason && { reason }),
        }),
      (out) => {
        afterRemove(queryClient, project.id, base, out)
        discard.saved()
        onClose()
      },
      removeGate(project, base),
    )
  }

  const pristine = base !== null && !dirty
  return (
    <>
      <form
        id={id}
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          submit(false)
        }}
        className="flex flex-1 flex-col gap-4"
      >
        {waiting && <ItemWaiting change={waiting} projectId={project.id} />}
        {/* Disabled as one while a change waits: every field, the pickers and links. */}
        <fieldset disabled={waiting !== undefined} className="contents">
          <ItemFieldset
            id={id}
            project={project}
            fields={fields}
            set={set}
            problems={problems}
            adding={!base}
            canCreateMaterial={canCreateMaterial}
            resetKey={resets}
          />
        </fieldset>
        {pristine && !waiting && (
          <p id={`${id}-pristine`} className="text-muted-foreground text-sm">
            No changes to save yet. Change a field to save the item.
          </p>
        )}
        <ItemFormFooter
          save={save}
          projectId={project.id}
          pressed={pressed}
          adding={!base}
          canRemove={base !== null && canEdit}
          saveOff={pristine || waiting !== undefined}
          describedBy={pristine && !waiting ? `${id}-pristine` : undefined}
          waiting={waiting !== undefined}
          onCheck={() => void checkLatest()}
          onRemove={remove}
          onCancel={discard.cancel}
          onAnother={() => submit(true)}
        />
      </form>
      <ItemApproval save={save} />
      {discard.dialog}
    </>
  )
}
