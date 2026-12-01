import { useQueryClient } from '@tanstack/react-query'
import type { BoqItemRow, ProjectDetail } from '@vento/shared'
import { LoaderCircleIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { type Guard, SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { OFFLINE_SAVE_ERROR } from '@/lib/api-errors'
import { useOnline } from '@/lib/connection'
import { isNotFound } from '@/lib/error-data'
import { client } from '@/lib/orpc'
import { can } from '@/lib/permissions'
import { useDiscard } from '../detail/use-discard'
import { boqItemQuery, invalidateCosts } from './costs-queries'
import { removeItem } from './item-changes'
import { ItemFieldset } from './item-fields'
import { ItemSaveProblem } from './item-save-problem'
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

export function ItemForm({ project, item, defaultPhaseId, canEdit, guard, onClose }: Props) {
  const id = useId()
  const queryClient = useQueryClient()
  const online = useOnline()
  const canCreateMaterial = can(useEffectiveAccess().permissions, 'projects', 'create')
  const [base, setBase] = useState(item)
  const [initial, setInitial] = useState(() =>
    item ? itemFields(item) : blankFields(startPhase(project, defaultPhaseId)),
  )
  const [fields, setFields] = useState(initial)
  const [problems, setProblems] = useState<FieldProblems>({})
  const [removing, setRemoving] = useState(false)
  const [resets, setResets] = useState(0)
  // Which button was pressed, so its own spinner turns (N5).
  const [pressed, setPressed] = useState<'save' | 'another'>('save')
  const save = useItemSave()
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
    void save.run(
      () =>
        'projectId' in parsed.input
          ? client.projects.boq.addItem(parsed.input)
          : client.projects.boq.updateItem(parsed.input),
      (saved) => {
        queryClient.setQueryData(boqItemQuery(saved.item.id).queryKey, saved.item)
        invalidateCosts(queryClient, project.id)
        toast.success(base ? 'Item saved' : 'Item added')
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

  async function remove() {
    if (!base) return
    setRemoving(true)
    const result = await removeItem(queryClient, project.id, base)
    setRemoving(false)
    if (result.ok) {
      discard.saved()
      onClose()
    } else {
      void save.run(
        () => Promise.reject(result.error),
        () => {},
      )
    }
  }

  const busy = save.pending || removing || save.checking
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
        {base !== null && !dirty && (
          <p id={`${id}-pristine`} className="text-muted-foreground text-sm">
            No changes to save yet. Change a field to save the item.
          </p>
        )}
        <SheetFooter>
          <ItemSaveProblem save={save} onCheck={() => void checkLatest()} />
          {!online && <p className="text-sm text-muted-foreground">{OFFLINE_SAVE_ERROR}</p>}
          <div className="flex flex-wrap items-center gap-2">
            {base && canEdit && (
              <Button
                type="button"
                variant="ghost"
                disabled={busy || !online}
                onClick={() => void remove()}
                className="text-destructive max-md:h-11"
              >
                {removing && <LoaderCircleIcon aria-hidden className="animate-spin" />}
                Remove item
              </Button>
            )}
            <span className="flex-1" />
            <Button type="button" variant="ghost" onClick={discard.cancel} className="max-md:h-11">
              Cancel
            </Button>
            {!base && (
              <Button
                type="button"
                variant="outline"
                disabled={busy || !online}
                onClick={() => submit(true)}
                className="max-md:h-11"
              >
                {save.pending && pressed === 'another' && (
                  <LoaderCircleIcon aria-hidden className="animate-spin" />
                )}
                Save and add another
              </Button>
            )}
            <Button
              type="submit"
              aria-describedby={base !== null && !dirty ? `${id}-pristine` : undefined}
              disabled={busy || !online || (base !== null && !dirty)}
              className="max-md:h-11 max-md:flex-1"
            >
              {save.pending && pressed === 'save' && (
                <LoaderCircleIcon aria-hidden className="animate-spin" />
              )}
              Save item
            </Button>
          </div>
        </SheetFooter>
      </form>
      {discard.dialog}
    </>
  )
}
