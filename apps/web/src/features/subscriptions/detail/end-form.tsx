import { useQuery } from '@tanstack/react-query'
import type { EndKind, EndQuote as EndQuoteData, SubscriptionDetail } from '@vento/shared'
import { formatDate, todayInLagos } from '@vento/ui/lib/format'
import { Input } from '@vento/ui/ui/input'
import { useEffect, useId, useRef, useState } from 'react'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { describedBy, focusFirst, LabeledField } from '@/features/sales/form-parts'
import { orpc } from '@/lib/orpc'
import { BlockerNote } from './end-blocker'
import { EndConfirmDialog } from './end-confirm-dialog'
import { EndEffects } from './end-effects'
import { EndFooter } from './end-footer'
import { EndQuote } from './end-quote'
import { EndReasonField, EndWhyField } from './end-reason'
import {
  draftProblems,
  END_FIELDS,
  type EndDraft,
  type EndProblems,
  quoteNow,
  startDraft,
} from './end-values'
import { useEnd } from './use-end'

type Props = {
  s: SubscriptionDetail
  kind: EndKind
  data: EndQuoteData
  guard: Guard
  onClose: () => void
}

/**
 * The end sheet's form: reason, **Takes effect on**, the refund, what happens and **Why?**. The
 * footer says what's in the way (in place of the button), who approves, or that it ends at once.
 */
export function EndForm({ s, kind, data, guard, onClose }: Props) {
  const id = useId()
  const formRef = useRef<HTMLFormElement>(null)
  const [today] = useState(todayInLagos)
  const [start] = useState(() => startDraft(kind, today))
  const [d, setDraft] = useState<EndDraft>(start)
  const [problems, setProblems] = useState<EndProblems>({})
  const [confirming, setConfirming] = useState(false)
  const dirty =
    d.note.trim() !== '' ||
    d.changing ||
    d.reason !== start.reason ||
    d.effectiveOn !== start.effectiveOn
  const discard = useDiscard(dirty, guard, onClose)
  const ending = useEnd(s.id, kind, () => {
    discard.saved()
    onClose()
  })
  const preview = useQuery({
    ...orpc.approvals.preview.queryOptions({
      input: {
        actionKey: 'sales.subscription.end',
        subject: { type: 'subscription', id: s.id },
        entityId: s.entityId,
        ngnAmount: data.receivedNgn,
      },
      staleTime: 30_000,
    }),
    enabled: data.can.needsApproval,
  }).data
  const chain = preview?.needed ? preview.chain : null
  const refusedByRule = preview?.needed ? preview.blocked : null
  const blocker = data.blockers[0] ?? null
  const canAct = data.can.atOnce || data.can.needsApproval
  const refund = data.quote ? quoteNow(data.quote, d) : null

  // The sheet opened on its title while this loaded: move on to the picked reason.
  useEffect(() => focusReasonOnLoad(formRef.current), [])

  const change = (patch: Partial<EndDraft>) => {
    setDraft((prev) => ({ ...prev, ...patch }))
    const keys = Object.keys(patch)
    if (keys.some((k) => problems[k as keyof EndProblems])) {
      setProblems((p) => Object.fromEntries(Object.entries(p).filter(([k]) => !keys.includes(k))))
    }
  }

  async function send() {
    const refused = await ending.end(data, d)
    setConfirming(false)
    if (!refused) return
    setProblems(refused)
    focusFirst(id, END_FIELDS, refused)
  }

  function submit() {
    if (ending.pending || !canAct || blocker || refusedByRule) return
    const found = draftProblems(d, {
      kind,
      today,
      subscribedOn: s.subscribedOn,
      quote: data.quote,
    })
    setProblems(found)
    if (Object.keys(found).length > 0) return focusFirst(id, END_FIELDS, found)
    if (data.can.atOnce) setConfirming(true)
    else void send()
  }

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
      className="flex flex-1 flex-col gap-5"
    >
      {blocker && <BlockerNote blocker={blocker} ownRequest={ownsBlocker(s, blocker)} />}
      {/* With something in the way the form is shown for reference only. */}
      <fieldset
        disabled={blocker !== null}
        className="flex min-w-0 flex-col gap-5 disabled:opacity-60"
      >
        <EndReasonField
          id={id}
          kind={kind}
          value={d.reason}
          problem={problems.reason}
          onChange={(reason) => change({ reason })}
        />
        <LabeledField
          id={`${id}-effectiveOn`}
          label="Takes effect on"
          hint={/^\d{4}-\d{2}-\d{2}$/.test(d.effectiveOn) ? formatDate(d.effectiveOn) : undefined}
          error={problems.effectiveOn}
        >
          <Input
            id={`${id}-effectiveOn`}
            type="date"
            name="effectiveOn"
            min={s.subscribedOn}
            max={today}
            value={d.effectiveOn}
            onChange={(e) => change({ effectiveOn: e.target.value })}
            className="tabular-nums sm:w-48"
            {...describedBy(`${id}-effectiveOn`, problems.effectiveOn, true)}
          />
        </LabeledField>
        <EndQuote
          id={id}
          data={data}
          projectName={s.project.name}
          draft={d}
          problems={problems}
          onChange={change}
        />
        <EndEffects id={id} effects={data.effects} refund={refund} />
        <EndWhyField
          id={id}
          kind={kind}
          value={d.note}
          problem={problems.note}
          onChange={(note) => change({ note })}
          onSend={submit}
        />
      </fieldset>
      <EndFooter
        kind={kind}
        blocked={blocker !== null}
        canAct={canAct}
        atOnce={data.can.atOnce}
        chain={chain}
        refusedByRule={refusedByRule}
        error={ending.error}
        pending={ending.pending}
        confirming={confirming}
        onKeep={discard.cancel}
      />
      <EndConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        s={s}
        kind={kind}
        pending={ending.pending}
        onConfirm={() => void send()}
      />
      {discard.dialog}
    </form>
  )
}

/** A reschedule the viewer asked for blocks the ending: they may open it in Approvals too. */
const ownsBlocker = (s: SubscriptionDetail, b: EndQuoteData['blockers'][number]) =>
  b.reason === 'reschedule_waiting' && s.pendingReschedule?.isOwn === true

/** Once the form arrives, focus moves on from the title to the picked reason (never from a field). */
function focusReasonOnLoad(form: HTMLElement | null) {
  const sheet = form?.closest<HTMLElement>('[data-slot="sheet-content"]')
  const at = document.activeElement
  const onTitle = !at || at === document.body || at.getAttribute('data-slot') === 'sheet-title'
  if (!sheet || !onTitle) return
  sheet.querySelector<HTMLElement>('[role="radio"][data-state="checked"]')?.focus()
}
