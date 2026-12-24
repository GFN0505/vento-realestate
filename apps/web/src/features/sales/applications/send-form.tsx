import { ORPCError } from '@orpc/client'
import { useQueryClient } from '@tanstack/react-query'
import { APPLICATION_WORDS, type SendApplicationOutput } from '@vento/shared'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection, useOnline } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { Button } from '@vento/ui/ui/button'
import { Input } from '@vento/ui/ui/input'
import { LinkIcon, LoaderCircleIcon, PrinterIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { toast } from 'sonner'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { type Guard, SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { useMe } from '@/features/preview/use-effective-permissions'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { client } from '@/lib/orpc'
import { PhoneField } from '../buyers/phone-field'
import { describedBy, focusFirst, LabeledField } from '../form-parts'
import { SALES_TOAST } from '../sales-toast'
import { invalidateApplications } from './applications-queries'
import { DefaultWordingNote } from './default-wording-note'
import { InterestField, PlanField, ProjectField } from './send-fields'
import {
  known,
  parseSend,
  rememberSend,
  SEND_FIELD_ORDER,
  type SendField,
  type SendValues,
  sendDirty,
  sendFieldProblem,
} from './send-values'
import { usePrintForm } from './use-print-form'
import { useSendOptions } from './use-send-options'

type Props = {
  projects: readonly { id: string; name: string; entityId: string }[]
  initial: SendValues
  guard: Guard
  onSent: (result: SendApplicationOutput) => void
  onClose: () => void
}

const PLAN_GONE = "That plan isn't offered on this project now. Choose another, or leave it blank."
const UNIT_GONE = "That home isn't on this project now. Choose another, or leave it blank."

/**
 * Where a refusal belongs: a home that can't be sold now is the interest's; NOT_FOUND is a plan
 * (or unit) withdrawn while the sheet was open. Everything else shows above the buttons.
 */
function refusalField(caught: unknown, v: SendValues): [SendField, string] | null {
  if (errorReason(caught) === 'interest_invalid' && caught instanceof Error) {
    return ['interest', caught.message]
  }
  if (caught instanceof ORPCError && caught.code === 'NOT_FOUND') {
    if (v.planId) return ['planId', PLAN_GONE]
    if (v.interest) return ['interest', UNIT_GONE]
  }
  return null
}

/**
 * The sheet's form: project (remembered), their name and phone, what they're considering, then
 * **Create link**. **Print form** gives the blank form for a walk-in, with no link at all.
 */
export function SendForm({ projects, initial, guard, onSent, onClose }: Props) {
  const id = useId()
  const me = useMe()
  const online = useOnline()
  const queryClient = useQueryClient()
  const [values, setValues] = useState(initial)
  const [problems, setProblems] = useState<Partial<Record<SendField, string>>>({})
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState(false)
  const project = projects.find((p) => p.id === values.projectId)
  // The unit the page named, read on its own when it isn't among the first listed.
  const named =
    values.projectId === initial.projectId && initial.interest.startsWith('unit:')
      ? initial.interest.slice('unit:'.length)
      : undefined
  const options = useSendOptions(values.projectId, project?.entityId, named)
  // A unit or plan the page named that's no longer offered is simply not sent.
  const current = known(values, options.interest, options.plans)
  const discard = useDiscard(sendDirty(values), guard, onClose)
  const print = usePrintForm()

  const set = (patch: Partial<SendValues>) => {
    setValues((v) => ({ ...v, ...patch }))
    const cleared = Object.keys(patch).map((k) => (k.startsWith('phone') ? 'phone' : k))
    setProblems((p) => Object.fromEntries(Object.entries(p).filter(([k]) => !cleared.includes(k))))
    setError(null)
  }
  const blur = (field: 'name' | 'phone') => {
    const problem = sendFieldProblem(field, values)
    setProblems(({ [field]: _, ...rest }) => (problem ? { ...rest, [field]: problem } : rest))
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (pending) return
    setError(null)
    const parsed = parseSend(current)
    if (!parsed.ok) {
      setProblems(parsed.problems)
      return focusFirst(id, SEND_FIELD_ORDER, parsed.problems)
    }
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setPending(true)
    try {
      const result = await client.sales.applications.send(parsed.input)
      if (me.organization) rememberSend(me.organization.id, current)
      invalidateApplications(queryClient)
      discard.saved()
      toast.success(
        APPLICATION_WORDS.linkReady(values.name.trim() || null, result.application.expiresAt),
        SALES_TOAST,
      )
      onSent(result)
    } catch (caught) {
      const refusal = refusalField(caught, current)
      if (refusal) {
        const [field, message] = refusal
        setProblems((p) => ({ ...p, [field]: message }))
        focusFirst(id, SEND_FIELD_ORDER, { [field]: message })
        if (field === 'planId') options.retryPlans()
        else options.retryUnits()
      } else setError(caught)
    } finally {
      setPending(false)
    }
  }

  return (
    <form id={id} noValidate onSubmit={submit} className="flex min-h-full flex-col gap-4">
      <ProjectField
        id={`${id}-projectId`}
        projects={projects}
        value={values.projectId}
        error={problems.projectId}
        onChange={(projectId) => set({ projectId, interest: '', planId: '' })}
      />
      {/* Beside the project: the warning is about its company's form. */}
      {options.form && <DefaultWordingNote form={options.form} />}
      <LabeledField id={`${id}-name`} label="Their name (optional)" error={problems.name}>
        <Input
          id={`${id}-name`}
          name="prospectName"
          autoComplete="off"
          autoCapitalize="words"
          spellCheck={false}
          maxLength={120}
          value={values.name}
          onChange={(e) => set({ name: e.target.value })}
          onBlur={() => blur('name')}
          {...describedBy(`${id}-name`, problems.name)}
        />
      </LabeledField>
      <div className="flex flex-col gap-1.5">
        <PhoneField
          id={id}
          label="Their phone (optional)"
          phoneCountry={values.phoneCountry}
          phoneNational={values.phoneNational}
          onChange={(patch) => set(patch)}
          onBlur={() => blur('phone')}
          error={problems.phone}
        />
        {!problems.phone && (
          <p className="text-muted-foreground text-xs">
            We fill these in on their form. They can change them.
          </p>
        )}
      </div>
      {/* What they're considering belongs to a project: shown once there is one. */}
      {values.projectId && (
        <>
          <InterestField
            id={`${id}-interest`}
            value={current.interest}
            options={options.interest}
            failed={options.interestFailed}
            dropped={values.interest === initial.interest ? options.dropped : null}
            error={problems.interest}
            onRetry={options.retryUnits}
            onChange={(interest) => set({ interest })}
          />
          <PlanField
            id={`${id}-planId`}
            value={current.planId}
            plans={options.plans}
            failed={options.plansFailed}
            error={problems.planId}
            onRetry={options.retryPlans}
            onChange={(planId) => set({ planId })}
          />
        </>
      )}
      <p className="text-[13px] text-muted-foreground">{APPLICATION_WORDS.linkLine}</p>
      <SheetFooter>
        <SaveErrorAlert error={error} />
        <div className="flex gap-2 sm:justify-end">
          <Button
            type="button"
            variant="outline"
            disabled={!project || print.busy || !online}
            aria-busy={print.busy || undefined}
            onClick={() => project && void print.print(project.id, project.name)}
            className="max-md:h-11"
          >
            {print.busy ? (
              <LoaderCircleIcon aria-hidden className="animate-spin" />
            ) : (
              <PrinterIcon aria-hidden />
            )}
            Print form
          </Button>
          <Button
            type="submit"
            disabled={pending || !online}
            aria-busy={pending || undefined}
            className="max-md:h-11 max-md:flex-1"
          >
            {pending ? (
              <LoaderCircleIcon aria-hidden className="animate-spin" />
            ) : (
              <LinkIcon aria-hidden />
            )}
            Create link
          </Button>
        </div>
      </SheetFooter>
      {discard.dialog}
    </form>
  )
}
