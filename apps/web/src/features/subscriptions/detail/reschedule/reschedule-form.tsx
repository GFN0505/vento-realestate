import { useQuery } from '@tanstack/react-query'
import {
  buildReschedule,
  type Currency,
  RESCHEDULE_NOTE_MIN,
  type RescheduleResult,
  type RescheduleStart,
  type SubscriptionDetail,
} from '@vento/shared'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { focusFirst } from '@/features/sales/form-parts'
import { orpc } from '@/lib/orpc'
import { RescheduleColumns } from './reschedule-columns'
import { TermFields, WhyFields } from './reschedule-fields'
import { RescheduleFooter } from './reschedule-footer'
import { RescheduleStays, RescheduleSummary } from './reschedule-summary'
import {
  balanceInNaira,
  draftProblems,
  newRows,
  nowRows,
  previewArgs,
  RESCHEDULE_FORM_FIELDS,
  type RescheduleDraft,
  type RescheduleField,
  type RescheduleProblems,
  rateLine,
  requestInput,
  startDraft,
} from './reschedule-values'
import { W } from './reschedule-words'
import { useReschedule } from './use-reschedule'

type Props = {
  s: SubscriptionDetail
  start: RescheduleStart
  again: string | undefined
  guard: Guard
  onClose: () => void
}

/** The function's errors, at their fields. */
const errorsOf = (r: RescheduleResult): RescheduleProblems =>
  Object.fromEntries(r.errors.map((e) => [e.field, e.message]))

/**
 * The sheet's form: what's in the way, **New months** and **Next due**, *Old → new*, *What stays
 * and moves*, *Now* and *New*, then **Reason** and **Why?**. The preview is the shared
 * `buildReschedule` in the browser, rebuilt only when the months or date change: no request per
 * keystroke. A refetched read (a payment landed) keeps everything typed.
 */
export function RescheduleForm({ s, start, again, guard, onClose }: Props) {
  const id = useId()
  const formRef = useRef<HTMLFormElement>(null)
  const [initial] = useState(() => startDraft(start))
  const [draft, setDraft] = useState<RescheduleDraft>(initial)
  const { months, nextDueOn } = draft
  const result = useMemo(
    () => buildReschedule(previewArgs(start, { months, nextDueOn })),
    [start, months, nextDueOn],
  )
  // While a field is mid-edit (an empty months box), the last good preview stays: no jumps.
  const lastGood = useRef<RescheduleResult | null>(null)
  if (result.totals) lastGood.current = result
  const shown = result.totals ? result : lastGood.current
  // **Ask again** with a date that has passed says so at once.
  const [problems, setProblems] = useState<RescheduleProblems>(() =>
    start.again ? errorsOf(result) : {},
  )
  const preview = useQuery({
    ...orpc.approvals.preview.queryOptions({
      input: {
        actionKey: 'sales.schedule.reschedule',
        subject: { type: 'subscription', id: s.id },
        entityId: s.entityId,
        ngnAmount: balanceInNaira(start),
      },
      staleTime: 30_000,
    }),
  }).data
  const chain = preview?.needed ? preview.chain : null
  const refusedByRule = preview?.needed ? preview.blocked : null
  const dirty = (Object.keys(initial) as (keyof RescheduleDraft)[]).some(
    (k) => draft[k] !== initial[k],
  )
  const discard = useDiscard(dirty, guard, onClose)
  const asking = useReschedule(s.id, again, () => {
    discard.saved()
    onClose()
  })
  const currency = start.currency as Currency

  // Desktop starts in **New months**; phones stay on the title, so no keyboard pops up.
  useEffect(() => focusMonthsOnLoad(formRef.current, id), [id])

  const change = (patch: Partial<RescheduleDraft>) => {
    setDraft((prev) => ({ ...prev, ...patch }))
    const keys = Object.keys(patch)
    if (keys.some((k) => problems[k as RescheduleField])) {
      setProblems((p) => Object.fromEntries(Object.entries(p).filter(([k]) => !keys.includes(k))))
    }
  }

  const leave = (field: RescheduleField) => {
    const found =
      field === 'note'
        ? draft.note.trim() !== '' && draft.note.trim().length < RESCHEDULE_NOTE_MIN
          ? W.errors.note
          : undefined
        : errorsOf(result)[field]
    setProblems((p) => ({ ...p, [field]: found }))
  }

  async function submit() {
    if (asking.pending || refusedByRule) return
    const found = draftProblems(draft, result)
    setProblems(found)
    if (Object.keys(found).length > 0) return focusFirst(id, RESCHEDULE_FORM_FIELDS, found)
    // A refusal (nothing to spread) has no rows to send; the server's blocker says why.
    if (!result.totals) return
    const refused = await asking.send(requestInput(start, draft, result))
    if (!refused) return
    setProblems(refused)
    focusFirst(id, RESCHEDULE_FORM_FIELDS, refused)
  }

  const fields = { id, draft, problems, onChange: change, onLeave: leave }
  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
      className="flex flex-1 flex-col gap-5"
    >
      <div className="flex min-w-0 flex-col gap-6">
        <TermFields {...fields} today={start.today} />
        {/* Phones read *Old → new* first (board RescheduleMobile); 1024 px puts the two side by side. */}
        <div className="gap-6 max-lg:contents lg:grid lg:grid-cols-2">
          <RescheduleSummary
            id={id}
            totals={shown?.totals ?? null}
            currency={currency}
            rate={start.rate?.rate ?? null}
            className="max-md:order-first"
          />
          <RescheduleStays id={id} totals={shown?.totals ?? null} currency={currency} />
        </div>
        <RescheduleColumns
          id={id}
          now={nowRows(s)}
          next={shown ? newRows(shown) : []}
          rateLine={rateLine(start)}
        />
        <WhyFields {...fields} onSend={() => void submit()} />
      </div>
      <RescheduleFooter
        blocked={false}
        chain={chain}
        refusedByRule={refusedByRule}
        error={asking.error}
        pending={asking.pending}
        onKeep={discard.cancel}
      />
      {discard.dialog}
    </form>
  )
}

/** Once the form arrives on a pointer device, focus moves from the title to **New months**. */
function focusMonthsOnLoad(form: HTMLElement | null, id: string) {
  if (!window.matchMedia?.('(pointer: fine)').matches) return
  const at = document.activeElement
  const onTitle = !at || at === document.body || at.getAttribute('data-slot') === 'sheet-title'
  const months = document.getElementById(`${id}-months`)
  if (form && onTitle && months) months.focus()
}
