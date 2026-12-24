import { useQueryClient } from '@tanstack/react-query'
import type { PlanTemplateRow } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection, useOnline } from '@vento/ui/lib/connection'
import { hasFinePointer } from '@vento/ui/lib/pointer'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { CalendarRangeIcon, LoaderCircleIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { type Guard, SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { focusFirst } from '@/features/sales/form-parts'
import { SheetFrame } from '@/features/team/sheet-frame'
import { client } from '@/lib/orpc'
import { PLAN_FORM_ID, PlanFields } from './plan-fields'
import {
  NEW_PLAN,
  PLAN_FIELDS,
  type PlanValues,
  parseNewPlan,
  parsePlanUpdate,
  samePlan,
  valuesFromPlan,
} from './plan-values'
import { plansKey } from './plans-queries'
import { PLANS_COPY } from './plans-words'
import type { PlanActions } from './use-plan-actions'

type Props = {
  /** `new`, a live plan, or undefined (closed). */
  target: 'new' | PlanTemplateRow | undefined
  actions: PlanActions
  onClose: () => void
}

/** New plan, or one plan's sheet (board PlanTemplates; `?plan=new|<id>`). */
export function PlanSheet({ target, actions, onClose }: Props) {
  const guard: Guard = useRef(null)
  // The last target stays on screen while the sheet slides out.
  const [shown, setShown] = useState(target)
  if (target && target !== shown) setShown(target)
  const plan = shown && shown !== 'new' ? shown : null
  return (
    <Sheet
      open={Boolean(target)}
      onOpenChange={(next) => !next && (!guard.current || guard.current()) && onClose()}
    >
      <SheetFrame
        title={plan ? plan.name : PLANS_COPY.newPlan}
        description={PLANS_COPY.description}
        lead={<CalendarRangeIcon aria-hidden className="size-5 text-muted-foreground" />}
      >
        {shown && (
          <Editor
            key={plan ? `${plan.id}:${plan.version}` : 'new'}
            plan={plan}
            actions={actions}
            guard={guard}
            onClose={onClose}
          />
        )}
      </SheetFrame>
    </Sheet>
  )
}

type EditorProps = {
  plan: PlanTemplateRow | null
  actions: PlanActions
  guard: Guard
  onClose: () => void
}

function Editor({ plan, actions, guard, onClose }: EditorProps) {
  const queryClient = useQueryClient()
  const online = useOnline()
  const start = plan ? valuesFromPlan(plan) : NEW_PLAN
  const [values, setValues] = useState<PlanValues>(start)
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState(false)
  const dirty = !plan || !samePlan(values, start)
  const changed = dirty && !samePlan(values, NEW_PLAN)
  const discard = useDiscard(changed, guard, onClose, 'plan')
  const [retiring, setRetiring] = useState(false)
  const [askRetire, setAskRetire] = useState(false)

  // Retire leaves the sheet: unsaved changes are asked about first, and it runs once.
  async function retire() {
    if (!plan || retiring) return
    setAskRetire(false)
    setRetiring(true)
    const done = await actions.retire(plan)
    setRetiring(false)
    if (!done) return
    discard.saved()
    onClose()
  }

  async function save() {
    if (pending) return
    setError(null)
    const update = plan ? parsePlanUpdate(values, plan) : null
    const create = plan ? null : parseNewPlan(values)
    const parsed = update ?? create
    if (!parsed) return
    if (!parsed.ok) {
      setProblems(parsed.problems)
      return focusFirst(PLAN_FORM_ID, PLAN_FIELDS, parsed.problems)
    }
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setPending(true)
    try {
      const saved =
        update?.ok === true
          ? await client.sales.planTemplates.update(update.input)
          : create?.ok === true
            ? await client.sales.planTemplates.create(create.input)
            : null
      if (!saved) return
      discard.saved()
      await queryClient.invalidateQueries({ queryKey: plansKey() })
      toast.success(plan ? PLANS_COPY.saved(saved.name) : PLANS_COPY.created(saved.name))
      onClose()
    } catch (caught) {
      setError(caught)
    } finally {
      setPending(false)
    }
  }

  return (
    <form
      id={PLAN_FORM_ID}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
      className="flex flex-1 flex-col gap-5"
    >
      <PlanFields
        values={values}
        problems={problems}
        autoFocusName={!plan && hasFinePointer()}
        onChange={(patch) => {
          setValues((v) => ({ ...v, ...patch }))
          const touched = Object.keys(patch).map((k) => (k === 'projects' ? 'projectIds' : k))
          if (touched.some((k) => problems[k])) {
            setProblems((p) =>
              Object.fromEntries(Object.entries(p).filter(([k]) => !touched.includes(k))),
            )
          }
        }}
      />
      <SheetFooter>
        <SaveErrorAlert error={error} />
        <div className="flex items-center gap-2">
          {plan && (
            <Button
              type="button"
              variant="ghost"
              disabled={retiring || pending}
              aria-busy={retiring || undefined}
              onClick={() => (changed && plan ? setAskRetire(true) : void retire())}
              className="-ml-2.5 text-muted-foreground max-md:h-11"
            >
              {retiring && <LoaderCircleIcon aria-hidden className="animate-spin" />}
              {PLANS_COPY.retire}
            </Button>
          )}
          <span className="flex-1" />
          <Button type="button" variant="ghost" onClick={discard.cancel} className="max-md:h-11">
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={pending || !online || !dirty}
            aria-busy={pending || undefined}
            className="max-md:h-11 max-md:flex-1"
          >
            {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            {plan ? PLANS_COPY.save : PLANS_COPY.create}
          </Button>
        </div>
      </SheetFooter>
      {discard.dialog}
      <ConfirmDialog
        open={askRetire}
        onOpenChange={setAskRetire}
        title={`Retire ${plan?.name ?? 'this plan'} without saving?`}
        confirmLabel="Discard changes and retire"
        cancelLabel="Keep editing"
        onConfirm={() => void retire()}
      >
        Your changes to this plan aren't saved. Retiring discards them.
      </ConfirmDialog>
    </form>
  )
}
