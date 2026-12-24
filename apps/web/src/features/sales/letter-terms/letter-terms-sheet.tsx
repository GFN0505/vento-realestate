import { useQuery, useQueryClient } from '@tanstack/react-query'
import { LETTER_TERMS_MAX, type LetterTerms } from '@vento/shared'
import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { useOnline } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { Button } from '@vento/ui/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Sheet } from '@vento/ui/ui/sheet'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { Textarea } from '@vento/ui/ui/textarea'
import { LoaderCircleIcon } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useFeature } from '@/features/availability/use-available-features'
import { type Guard, SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { SheetFrame } from '@/features/team/sheet-frame'
import { focusOnOpen } from '@/features/vendors/open-focus'
import { client, orpc } from '@/lib/orpc'
import { SALES_TOAST } from '../sales-toast'
import type { LetterTermsProps } from './letter-terms-lazy'
import { letterTermsQuery } from './letter-terms-queries'
import {
  keepWords,
  parseRefund,
  REFUND_FIELDS,
  type RefundDraft,
  RefundTermsFields,
  refundDraftOf,
  sameRefund,
} from './refund-terms-fields'

/**
 * Letter terms (plan §8, pattern: side sheet): the project's terms printed on every letter of
 * offer, written by the developer's lawyers. Until they're saved the letter carries the
 * placeholder and can't go to a buyer. **Save terms** for those who edit documents; others read.
 * With payments (`finance`), the project's refund terms sit under them (Sales slice 7).
 */
export function LetterTermsSheet({ open, project, onClose }: LetterTermsProps) {
  const guard: Guard = useRef(null)
  const query = useQuery(letterTermsQuery(project.id))
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (next || (guard.current && !guard.current())) return
        onClose()
      }}
    >
      <SheetFrame
        onOpenAutoFocus={focusOnOpen('textarea')}
        title="Letter terms"
        description={`${project.name} · printed on every letter of offer`}
      >
        {query.data ? (
          <TermsForm key={query.data.version} terms={query.data} guard={guard} onClose={onClose} />
        ) : query.isError ? (
          <div className="flex flex-col items-start gap-2">
            <p role="alert" className="text-[13px] text-muted-foreground">
              The terms couldn't load. Check your connection and try again.
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void query.refetch()}
              className="max-md:h-11"
            >
              Try again
            </Button>
          </div>
        ) : (
          <Skeleton aria-hidden className="h-64 w-full rounded-[10px]" />
        )}
      </SheetFrame>
    </Sheet>
  )
}

function TermsForm({
  terms,
  guard,
  onClose,
}: {
  terms: LetterTerms
  guard: Guard
  onClose: () => void
}) {
  const id = useId()
  const online = useOnline()
  const queryClient = useQueryClient()
  const refunds = useFeature('finance')
  const start = terms.isPlaceholder ? '' : terms.body
  const [body, setBody] = useState(start)
  const [refundStart] = useState(() => refundDraftOf(terms.refund))
  const [refund, setRefund] = useState<RefundDraft>(refundStart)
  const [refundProblems, setRefundProblems] = useState<Partial<Record<keyof RefundDraft, string>>>(
    {},
  )
  const [problem, setProblem] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const discard = useDiscard(body !== start || !sameRefund(refund, refundStart), guard, onClose)

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (pending) return
    if (body.trim() === '') {
      setProblem('Write the terms')
      document.getElementById(`${id}-body`)?.focus()
      return
    }
    const parsed = refunds ? parseRefund(refund) : null
    if (parsed && !parsed.ok) {
      setRefundProblems(parsed.problems)
      const first = REFUND_FIELDS.find((k) => parsed.problems[k])
      if (first) document.getElementById(`${id}-${first}`)?.focus()
      return
    }
    if (!online) return setProblem(OFFLINE_SAVE_ERROR)
    setPending(true)
    setProblem(null)
    try {
      await client.sales.letterTerms.save({
        projectId: terms.projectId,
        expectedVersion: terms.version,
        body: body.trim(),
        // Left out without payments: the server keeps what's there.
        ...(parsed?.ok && { refund: parsed.value }),
      })
      await queryClient.invalidateQueries({ queryKey: orpc.sales.key() })
      discard.saved()
      toast.success('Letter terms saved', SALES_TOAST)
      onClose()
    } catch (error) {
      setProblem(apiErrorMessage(error))
      if (errorReason(error) === 'stale')
        void queryClient.invalidateQueries({ queryKey: orpc.sales.letterTerms.key() })
    } finally {
      setPending(false)
    }
  }

  if (!terms.can.edit) {
    return (
      <div className="flex flex-col gap-3 text-[13px]">
        <p className="text-muted-foreground">
          {terms.isPlaceholder
            ? 'No terms yet. Someone who edits documents sets them.'
            : `Set by ${terms.updatedByName ?? 'your team'}. Someone who edits documents can change them.`}
        </p>
        {!terms.isPlaceholder && (
          <p className="whitespace-pre-line rounded-[10px] border p-3.5">{terms.body}</p>
        )}
        {refunds && (
          <dl className="flex flex-col gap-1.5 rounded-[10px] border p-3.5">
            <dt className="font-medium">Refund terms</dt>
            <dd className="text-muted-foreground">
              On cancellation: {keepWords(terms.refund.onCancel)}
            </dd>
            <dd className="text-muted-foreground">
              On default: {keepWords(terms.refund.onDefault)}
            </dd>
          </dl>
        )}
      </div>
    )
  }
  return (
    <form id={id} noValidate onSubmit={submit} className="flex min-h-full flex-col gap-4">
      {terms.isPlaceholder && (
        <p
          role="note"
          className="rounded-[10px] border border-status-amber-border bg-status-amber-bg px-3.5 py-3 text-[13px] text-status-amber-fg"
        >
          Letters print "These terms are a placeholder for your lawyers to replace." until you save
          these, and can't be emailed or shared with buyers.
        </p>
      )}
      <Field data-invalid={!!problem}>
        <FieldLabel htmlFor={`${id}-body`}>Terms</FieldLabel>
        <Textarea
          id={`${id}-body`}
          name="terms"
          rows={14}
          maxLength={LETTER_TERMS_MAX}
          value={body}
          placeholder="1. This offer is open until the date above…"
          onChange={(e) => {
            setBody(e.target.value)
            setProblem(null)
          }}
          aria-invalid={!!problem}
          aria-describedby={`${id}-hint`}
        />
        <FieldDescription id={`${id}-hint`} className="flex justify-between gap-3">
          <span>Plain text. Put each clause on its own line.</span>
          <span className="shrink-0 tabular-nums">
            {body.length.toLocaleString('en-NG')} / {LETTER_TERMS_MAX.toLocaleString('en-NG')}
          </span>
        </FieldDescription>
        <FieldError>{problem}</FieldError>
      </Field>
      {refunds && (
        <RefundTermsFields
          formId={id}
          draft={refund}
          problems={refundProblems}
          onChange={(patch) => {
            setRefund((r) => ({ ...r, ...patch }))
            setRefundProblems((p) => {
              const next = { ...p }
              for (const k of Object.keys(patch)) delete next[k as keyof RefundDraft]
              return next
            })
          }}
        />
      )}
      <SheetFooter>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={discard.cancel} className="max-md:h-11">
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={pending || !online}
            aria-busy={pending || undefined}
            className="max-md:h-11 max-md:flex-1"
          >
            {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            Save terms
          </Button>
        </div>
      </SheetFooter>
      {discard.dialog}
    </form>
  )
}
