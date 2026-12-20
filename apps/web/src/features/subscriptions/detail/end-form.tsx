import { useQuery } from '@tanstack/react-query'
import {
  END_NOTE_MAX,
  END_REASON_LABELS,
  END_REASONS_BY_KIND,
  type EndKind,
  type EndQuote as EndQuoteData,
  type SubscriptionDetail,
} from '@vento/shared'
import { LoaderCircleIcon, ShieldIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { type Guard, SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { describedBy, focusFirst, LabeledField } from '@/features/sales/form-parts'
import { ChoiceChips } from '@/features/site-diary/form/choice-chips'
import { useOnline } from '@/lib/connection'
import { formatDate, todayInLagos } from '@/lib/format'
import { orpc } from '@/lib/orpc'
import { CANT_END, EndBlockerNote } from './end-blocker'
import { EndConfirmDialog } from './end-confirm-dialog'
import { EndEffects } from './end-effects'
import { EndQuote } from './end-quote'
import {
  draftProblems,
  END_FIELDS,
  type EndDraft,
  type EndProblems,
  startDraft,
} from './end-values'
import { END_COPY, endTitle } from './ending-words'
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
  const online = useOnline()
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
  const canAct = blocker === null && (data.can.atOnce || data.can.needsApproval)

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
    if (ending.pending || !canAct || refusedByRule) return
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
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
      className="flex flex-1 flex-col gap-5"
    >
      <div id={`${id}-reason`} tabIndex={-1} className="outline-hidden">
        <ChoiceChips
          legend="Reason"
          choices={END_REASONS_BY_KIND[kind].map((r) => ({
            value: r,
            label: END_REASON_LABELS[r],
          }))}
          value={d.reason}
          onChange={(reason) => change({ reason })}
          invalid={Boolean(problems.reason)}
        />
      </div>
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
      <EndEffects id={id} effects={data.effects} />
      <LabeledField id={`${id}-note`} label="Why?" hint={END_COPY.whyHint} error={problems.note}>
        <Textarea
          id={`${id}-note`}
          name="note"
          rows={3}
          maxLength={END_NOTE_MAX}
          value={d.note}
          placeholder={
            kind === 'defaulted'
              ? 'e.g. Unreachable since October; three instalments unpaid'
              : 'e.g. The buyer is relocating and asked to cancel'
          }
          onChange={(e) => change({ note: e.target.value })}
          onKeyDown={(e) => {
            // ⌘↵ sends from the box; a plain Enter is a new line.
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit()
          }}
          {...describedBy(`${id}-note`, problems.note, true)}
        />
      </LabeledField>
      <SheetFooter>
        {blocker ? (
          <EndBlockerNote blocker={blocker} />
        ) : (
          <SaveErrorAlert error={refusedByRule ? new Error(refusedByRule) : ending.error} />
        )}
        {canAct && chain && !refusedByRule && (
          <p className="flex items-start gap-2 text-[13px]">
            <ShieldIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            {chain} Nothing changes until then.
          </p>
        )}
        {!canAct && !blocker && <p className="text-[13px] text-muted-foreground">{CANT_END}</p>}
        {canAct && data.can.atOnce && (
          <p className="text-[13px] text-muted-foreground">
            Nothing has been received, so this takes effect at once.
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={discard.cancel} className="max-md:h-11">
            {END_COPY.keep}
          </Button>
          {canAct && (
            <Button
              type="submit"
              variant={data.can.atOnce ? 'destructive' : 'default'}
              disabled={ending.pending || !online || Boolean(refusedByRule)}
              aria-busy={ending.pending || undefined}
              title={online ? undefined : "You're offline. Try again when you're back online."}
              className="max-md:h-11 max-md:flex-1"
            >
              {ending.pending && !confirming && (
                <LoaderCircleIcon aria-hidden className="animate-spin" />
              )}
              {data.can.atOnce ? endTitle(kind) : 'Send for approval'}
            </Button>
          )}
        </div>
      </SheetFooter>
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
