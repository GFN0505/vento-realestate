import { useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  checkPaidTwiceInput,
  PAID_TWICE_NOTE_MAX,
  type PaidTwiceOutcome,
  type PaidTwiceRow,
} from '@vento/shared'
import { apiErrorMessage, errorReason, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import { Textarea } from '@vento/ui/ui/textarea'
import { LoaderCircleIcon } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import { client, orpc } from '@/lib/orpc'
import { can } from '@/lib/permissions'
import { PickOne } from '../transfers/pick-one'
import { outcomeOptions, PAID_TWICE_COPY, pairOf } from './paid-twice-words'

type Draft = { outcome: PaidTwiceOutcome | ''; note: string }
/** What's picked and typed per check, for this visit: closing or a failed save keeps it. */
const drafts = new Map<string, Draft>()

const link =
  'rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center'

/**
 * **Mark checked** (plan §8.8): what Finance found. *One payment was recorded twice* offers
 * **Reverse** on each receipt (the usual approval, for those who may reverse); *Something else*
 * needs a note. It moves no money. Someone else checking first says so (a toast, and words the
 * list keeps once the check leaves it), and the list reads again.
 */
export function MarkChecked({
  c,
  onCancel,
  onChecked,
  onAnswered,
}: {
  c: PaidTwiceRow
  onCancel: () => void
  /** Saved: the check leaves the list, so focus goes somewhere that stays. */
  onChecked: () => void
  /** Someone else checked it first: why, for the list to keep. */
  onAnswered: (words: string) => void
}) {
  const reverses = can(useEffectiveAccess().permissions, 'finance', 'edit')
  const id = useId()
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<Draft>(() => drafts.get(c.id) ?? { outcome: '', note: '' })
  const [problems, setProblems] = useState<{ outcome?: string; note?: string }>({})
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState(false)
  const first = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const change = (patch: Partial<Draft>) => {
    const next = { ...draft, ...patch }
    setDraft(next)
    drafts.set(c.id, next)
  }

  async function save() {
    if (pending) return
    if (!draft.outcome) {
      setProblems({ outcome: 'Pick what you found' })
      first.current?.focus()
      return
    }
    const parsed = checkPaidTwiceInput.safeParse({
      id: c.id,
      outcome: draft.outcome,
      note: draft.note.trim() === '' ? null : draft.note,
    })
    if (!parsed.success) {
      setProblems({ note: parsed.error.issues[0]?.message })
      box.current?.focus()
      return
    }
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setPending(true)
    setError(null)
    try {
      await client.payments.checkPaidTwice(parsed.data)
      drafts.delete(c.id)
      toast.success(PAID_TWICE_COPY.checkedToast)
      onChecked()
    } catch (caught) {
      setError(caught)
      if (errorReason(caught) === 'already_checked') {
        toast.error(PAID_TWICE_COPY.checkedByOther)
        onAnswered(apiErrorMessage(caught))
      }
    } finally {
      void queryClient.invalidateQueries({ queryKey: orpc.payments.key() })
      void queryClient.invalidateQueries({ queryKey: orpc.finance.home.key() })
      setPending(false)
    }
  }

  const receipts = pairOf(c).filter((s) => s.receiptId !== null)
  return (
    <form
      noValidate
      aria-label={PAID_TWICE_COPY.markChecked}
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
      className="flex flex-col gap-3"
    >
      <PickOne
        id={`${id}-outcome`}
        title={PAID_TWICE_COPY.outcomeLabel}
        options={outcomeOptions(c)}
        value={draft.outcome}
        firstRef={first}
        error={problems.outcome}
        onChange={(outcome) => {
          change({ outcome })
          setProblems({})
        }}
      />
      {draft.outcome === 'same_money' && reverses && receipts.length > 0 && (
        <div className="flex flex-col gap-1 rounded-[10px] border bg-muted/40 px-3.5 py-2.5 text-[13px]">
          <span>{PAID_TWICE_COPY.reverseHint}</span>
          <span className="flex flex-wrap gap-x-4">
            {receipts.map((s) => (
              <Link
                key={s.key}
                to="/finance/receipts/{-$receiptId}"
                params={{ receiptId: s.receiptId ?? '' }}
                search={(prev) => ({ entity: prev.entity, sheet: 'reverse' as const })}
                className={link}
              >
                Reverse {s.what}
              </Link>
            ))}
          </span>
        </div>
      )}
      <LabeledField
        id={`${id}-note`}
        label={draft.outcome === 'other' ? PAID_TWICE_COPY.noteLabel : PAID_TWICE_COPY.noteOptional}
        hint={PAID_TWICE_COPY.noteHint}
        error={problems.note}
      >
        <Textarea
          ref={box}
          id={`${id}-note`}
          name="note"
          rows={2}
          maxLength={PAID_TWICE_NOTE_MAX}
          autoComplete="off"
          value={draft.note}
          onChange={(e) => {
            change({ note: e.target.value })
            if (problems.note) setProblems((p) => ({ ...p, note: undefined }))
          }}
          {...describedBy(`${id}-note`, problems.note, true)}
        />
      </LabeledField>
      <SaveErrorAlert error={error} />
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          onClick={onCancel}
          disabled={pending}
          className="max-md:h-11 max-md:flex-1"
        >
          {PAID_TWICE_COPY.cancel}
        </Button>
        <Button
          type="submit"
          disabled={pending}
          aria-busy={pending || undefined}
          className="max-md:h-11 max-md:flex-1"
        >
          {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
          {pending ? PAID_TWICE_COPY.marking : PAID_TWICE_COPY.markChecked}
        </Button>
      </div>
    </form>
  )
}
