import { useQueryClient } from '@tanstack/react-query'
import {
  closeTransferNoticeInput,
  NOT_SEEN_NOTE_MAX,
  NOT_SEEN_REASON_WORDS,
  NOT_SEEN_REASONS,
  type NotSeenReason,
  type TransferNoticeItem,
} from '@vento/shared'
import { apiErrorMessage, errorReason, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import { Textarea } from '@vento/ui/ui/textarea'
import { LoaderCircleIcon } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import { client, orpc } from '@/lib/orpc'
import { PickOne } from './pick-one'
import { TRANSFERS_COPY } from './transfers-words'

/** What's picked and typed per notice, for this visit: Back, a failed save or a reload of the sheet keep it. */
type Draft = { reason: NotSeenReason | ''; note: string }
const drafts = new Map<string, Draft>()

const OPTIONS = NOT_SEEN_REASONS.map((value) => ({
  value,
  label: NOT_SEEN_REASON_WORDS[value].label,
}))

/**
 * **Not in the bank** (plan §4): one of four fixed reasons, whose fixed words go to the buyer,
 * and an optional note that stays with Finance. A notice someone else answered meanwhile says so
 * (a toast, and words the sheet keeps once the form goes) and the sheet reads it again.
 */
export function NotInBankForm({
  n,
  onAnswered,
  onDone,
  onCancel,
}: {
  n: TransferNoticeItem
  /** Someone else answered it first: why, for the sheet to keep. */
  onAnswered: (words: string) => void
  onDone: () => void
  onCancel: () => void
}) {
  const id = useId()
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<Draft>(() => drafts.get(n.id) ?? { reason: '', note: '' })
  const [problems, setProblems] = useState<{ reason?: string; note?: string }>({})
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState(false)
  const first = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  // It opens below the facts: on a phone the reasons would sit under the fold, so they come up.
  useEffect(() => {
    first.current?.focus({ preventScroll: true })
    first.current?.scrollIntoView?.({ block: 'center' })
  }, [])
  const change = (patch: Partial<Draft>) => {
    const next = { ...draft, ...patch }
    setDraft(next)
    drafts.set(n.id, next)
  }

  async function save() {
    if (pending) return
    if (!draft.reason) {
      setProblems({ reason: 'Pick what to tell the buyer' })
      first.current?.focus()
      return
    }
    const parsed = closeTransferNoticeInput.safeParse({
      id: n.id,
      reason: draft.reason,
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
      await client.payments.closeTransferNotice(parsed.data)
      drafts.delete(n.id)
      toast.success(TRANSFERS_COPY.markedToast)
      onDone()
    } catch (caught) {
      setError(caught)
      if (errorReason(caught) === 'already_closed') {
        toast.error(TRANSFERS_COPY.closedByOther)
        onAnswered(apiErrorMessage(caught))
      }
    } finally {
      // Received or closed meanwhile, or now not seen: every list and the notice read again.
      void queryClient.invalidateQueries({ queryKey: orpc.payments.key() })
      void queryClient.invalidateQueries({ queryKey: orpc.finance.home.key() })
      setPending(false)
    }
  }

  return (
    <form
      noValidate
      aria-label={TRANSFERS_COPY.notInBank}
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
      className="flex flex-col gap-4 border-t pt-4"
    >
      <PickOne
        id={`${id}-reason`}
        title={TRANSFERS_COPY.reasonLabel}
        options={OPTIONS}
        value={draft.reason}
        firstRef={first}
        error={problems.reason}
        onChange={(reason) => {
          change({ reason })
          setProblems((p) => ({ ...p, reason: undefined }))
        }}
      />
      <LabeledField
        id={`${id}-note`}
        label={TRANSFERS_COPY.noteLabel}
        hint={TRANSFERS_COPY.noteHint}
        error={problems.note}
      >
        <Textarea
          ref={box}
          id={`${id}-note`}
          name="note"
          rows={3}
          maxLength={NOT_SEEN_NOTE_MAX}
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
          {TRANSFERS_COPY.cancel}
        </Button>
        <Button
          type="submit"
          disabled={pending}
          aria-busy={pending || undefined}
          className="max-md:h-11 max-md:flex-1"
        >
          {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
          {pending ? TRANSFERS_COPY.marking : TRANSFERS_COPY.markNotSeen}
        </Button>
      </div>
    </form>
  )
}
