import { useQueryClient } from '@tanstack/react-query'
import { MAX_REQUEST_LINES, type ProjectDetail, REQUEST_NOTE_MAX } from '@vento/shared'
import { apiErrorMessage, errorReason, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection, useOnline } from '@vento/ui/lib/connection'
import { todayInLagos } from '@vento/ui/lib/format'
import { hasFinePointer } from '@vento/ui/lib/pointer'
import { Button } from '@vento/ui/ui/button'
import { Field, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Input } from '@vento/ui/ui/input'
import { Textarea } from '@vento/ui/ui/textarea'
import { LoaderCircleIcon, PackagePlusIcon, PlusIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { toast } from 'sonner'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { client } from '@/lib/orpc'
import { AreaChips } from './area-chips'
import { BoqSearch } from './boq-search'
import { invalidateProcurement, requestQuery } from './procurement-queries'
import { estimateText, goesToText, PROCUREMENT_COPY } from './procurement-words'
import { RequestLinesFields } from './request-lines-fields'
import {
  blankRequest,
  itemLine,
  type RequestForm,
  type RequestLine,
  type RequestProblems,
  requestEstimate,
  requestInput,
  typedRequestLine,
} from './request-values'

type Props = {
  project: ProjectDetail
  guard: Guard
  onOpen: (id: string) => void
  onClose: () => void
}

/**
 * Request materials (boards MaterialRequest, MaterialRequestMobile; `?request=new`): items from
 * the BoQ (with what's in it and its rate) or typed, a quantity each, "Needed on site by" (3 days
 * out), an area and a note; the estimate at BoQ rates underneath. **Send request** needs a
 * connection (requests aren't queued); what was typed stays.
 */
export function RequestNewForm({ project, guard, onOpen, onClose }: Props) {
  const id = useId()
  const queryClient = useQueryClient()
  const online = useOnline()
  const today = todayInLagos()
  const [initial] = useState(() => blankRequest(today))
  const [form, setForm] = useState<RequestForm>(initial)
  const [problems, setProblems] = useState<RequestProblems>({})
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState(false)
  const dirty = form.lines.length > 0 || form.note.trim() !== '' || form.areaId !== null
  const discard = useDiscard(dirty, guard, onClose, 'request')
  const set = (patch: Partial<RequestForm>) => setForm((f) => ({ ...f, ...patch }))
  const setLine = (i: number, patch: Partial<RequestLine>) =>
    setForm((f) => ({ ...f, lines: f.lines.map((l, at) => (at === i ? { ...l, ...patch } : l)) }))
  const addLine = (line: RequestLine) => {
    setForm((f) => ({ ...f, lines: [...f.lines, line] }))
    // Desktop: the new line's first field takes the cursor. Phones keep the keyboard down.
    if (!hasFinePointer()) return
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(`#${CSS.escape(id)} li:last-of-type input`)?.focus(),
    )
  }
  const { estimate, notInBoq } = requestEstimate(form.lines)
  const full = form.lines.length >= MAX_REQUEST_LINES
  // "Needed by" in the past by the server's Lagos day belongs on the date, not above the buttons.
  const datePast = errorReason(error) === 'needed_by_past'
  const dateProblem = problems.neededBy ?? (datePast ? apiErrorMessage(error) : undefined)

  async function send() {
    const parsed = requestInput(project.id, form)
    if (!parsed.ok) {
      setProblems(parsed.problems)
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>(`#${CSS.escape(id)} [aria-invalid="true"]`)?.focus(),
      )
      return
    }
    setProblems({})
    setError(null)
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setPending(true)
    try {
      const sent = await client.projects.requests.create(parsed.input)
      const { goesTo, ...row } = sent
      queryClient.setQueryData(requestQuery(row.id).queryKey, row)
      invalidateProcurement(queryClient)
      const to = goesTo.map((g) => g.name)
      toast.success(
        to.length ? `${sent.reference} sent to ${to.join(', ')}` : `${sent.reference} sent`,
        {
          description: goesToText(to) ?? undefined,
        },
      )
      discard.saved()
      onOpen(row.id)
    } catch (caught) {
      setError(caught)
    } finally {
      setPending(false)
    }
  }

  return (
    <form
      id={id}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        void send()
      }}
      className="flex flex-1 flex-col gap-5"
    >
      <div className="flex flex-col gap-3">
        <span className="font-semibold text-sm">Items</span>
        <RequestLinesFields
          lines={form.lines}
          problems={problems}
          onLine={setLine}
          onRemove={(i) => setForm((f) => ({ ...f, lines: f.lines.filter((_, at) => at !== i) }))}
        />
        {problems.lines && (
          <p role="alert" className="text-destructive text-xs">
            {problems.lines}
          </p>
        )}
        {!full && (
          <>
            <BoqSearch
              id={`${id}-boq`}
              projectId={project.id}
              picked={form.lines.flatMap((l) => (l.item ? [l.item.id] : []))}
              onPick={(item) => addLine(itemLine(item))}
            />
            <Button
              type="button"
              variant="ghost"
              onClick={() => addLine(typedRequestLine())}
              className="w-fit max-md:h-11"
            >
              <PlusIcon aria-hidden />
              Add item not in the BoQ
            </Button>
          </>
        )}
      </div>
      <Field data-invalid={!!dateProblem}>
        <FieldLabel htmlFor={`${id}-needed`}>Needed on site by</FieldLabel>
        <Input
          id={`${id}-needed`}
          name="neededBy"
          type="date"
          min={today}
          value={form.neededBy}
          aria-invalid={!!dateProblem}
          onChange={(e) => set({ neededBy: e.target.value })}
        />
        <FieldError>{dateProblem}</FieldError>
      </Field>
      <AreaChips areas={project.areas} value={form.areaId} onChange={(areaId) => set({ areaId })} />
      <Field data-invalid={!!problems.note}>
        <FieldLabel htmlFor={`${id}-note`}>Note (optional)</FieldLabel>
        <Textarea
          id={`${id}-note`}
          name="note"
          rows={3}
          maxLength={REQUEST_NOTE_MAX}
          value={form.note}
          placeholder="Pour planned Tuesday. Need cement on site by Monday."
          aria-invalid={!!problems.note}
          onChange={(e) => set({ note: e.target.value })}
        />
        <FieldError>{problems.note}</FieldError>
      </Field>
      <div className="sticky -bottom-5 -mx-5 -mb-5 mt-auto flex flex-col gap-3 border-t bg-card px-5 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:-mx-6 sm:px-6">
        <p aria-live="polite" className="text-[13px] tabular-nums">
          {form.lines.length > 0 ? estimateText(estimate, notInBoq) : 'Add the items you need.'}
        </p>
        <SaveErrorAlert error={datePast ? null : error} />
        {!online && (
          <p className="text-muted-foreground text-xs">{PROCUREMENT_COPY.offlineRequest}</p>
        )}
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={discard.cancel}
            disabled={pending}
            className="max-md:h-11"
          >
            Cancel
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
              <PackagePlusIcon aria-hidden />
            )}
            {PROCUREMENT_COPY.sendRequest}
          </Button>
        </div>
      </div>
      {discard.dialog}
    </form>
  )
}
