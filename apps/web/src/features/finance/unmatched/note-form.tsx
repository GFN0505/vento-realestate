import { NOTE_MAX, NOTE_MIN, settlementNote } from '@vento/shared'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { hasFinePointer } from '@vento/ui/lib/pointer'
import { Button } from '@vento/ui/ui/button'
import { Textarea } from '@vento/ui/ui/textarea'
import { LoaderCircleIcon } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import { MATCH_COPY } from './match-words'

/**
 * What's typed in a note, per payment or settlement, for this visit: closing the sheet, a failed
 * save or the next payment never loses it.
 */
const drafts = new Map<string, string>()

/**
 * The button that opened a note, and a way back to it: Cancel (or Escape) puts focus where it was
 * before the form replaced the button.
 */
export function useOpener<T extends HTMLElement = HTMLButtonElement>() {
  const ref = useRef<T>(null)
  const back = () => requestAnimationFrame(() => ref.current?.focus())
  return { ref, back }
}

/** A refusal (CONFLICT: matched, closed or explained meanwhile) reads its screen again first. */
export async function refreshOnConflict<T>(
  save: () => Promise<T>,
  refresh: () => Promise<unknown>,
) {
  try {
    return await save()
  } catch (caught) {
    if ((caught as { code?: string } | null)?.code === 'CONFLICT') await refresh()
    throw caught
  }
}

type Props = {
  /** The payment's or settlement's id: the draft is kept under it. */
  draftKey: string
  label?: string
  submitLabel: string
  /** The note already on it (Leave for later again), when nothing new is typed. */
  initial?: string
  /** Saves it; a refusal throws and is said above the buttons, with the note kept. */
  onSubmit: (note: string) => Promise<void>
  onCancel?: () => void
}

/**
 * A short note (5 to 500 characters) with its own Save and Cancel, inline where it's asked for:
 * Leave for later, Close · refunded in Paystack and Mark explained. ⌘↵ saves from the box.
 */
export function NoteForm({
  draftKey,
  label = MATCH_COPY.noteLabel,
  submitLabel,
  initial = '',
  onSubmit,
  onCancel,
}: Props) {
  const id = useId()
  const [note, setNote] = useState(() => drafts.get(draftKey) ?? initial)
  const [problem, setProblem] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState(false)
  const running = useRef(false)
  const box = useRef<HTMLTextAreaElement>(null)

  async function save() {
    if (running.current) return
    const parsed = settlementNote.safeParse(note)
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? `Write at least ${NOTE_MIN} characters`)
      box.current?.focus()
      return
    }
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    running.current = true
    setPending(true)
    setError(null)
    try {
      await onSubmit(parsed.data)
      drafts.delete(draftKey)
    } catch (caught) {
      setError(caught)
    } finally {
      running.current = false
      setPending(false)
    }
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
      // Escape cancels (beside the list; a sheet closes on Escape before it gets here).
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !onCancel || pending) return
        e.preventDefault()
        e.stopPropagation()
        onCancel()
      }}
      className="flex flex-col gap-3"
    >
      <LabeledField id={id} label={label} hint={MATCH_COPY.noteHint} error={problem}>
        <Textarea
          ref={box}
          id={id}
          name="note"
          rows={3}
          maxLength={NOTE_MAX}
          autoComplete="off"
          // Desktop only: a phone keeps its keyboard down until the box is tapped.
          autoFocus={hasFinePointer()}
          value={note}
          onChange={(e) => {
            setNote(e.target.value)
            drafts.set(draftKey, e.target.value)
            if (e.target.value.trim().length >= NOTE_MIN) setProblem(null)
          }}
          onBlur={() => {
            const n = note.trim().length
            if (n > 0 && n < NOTE_MIN) setProblem(`Write at least ${NOTE_MIN} characters`)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void save()
          }}
          {...describedBy(id, problem, true)}
        />
      </LabeledField>
      <SaveErrorAlert error={error} />
      <div className="flex flex-wrap justify-end gap-2">
        {onCancel && (
          <Button
            type="button"
            variant="ghost"
            onClick={onCancel}
            disabled={pending}
            className="max-md:h-11 max-md:flex-1"
          >
            {MATCH_COPY.cancel}
          </Button>
        )}
        <Button
          type="submit"
          disabled={pending}
          aria-busy={pending || undefined}
          className="max-md:h-11 max-md:flex-1"
        >
          {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
          {submitLabel}
        </Button>
      </div>
    </form>
  )
}
