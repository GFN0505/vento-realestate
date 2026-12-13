import { useQueryClient } from '@tanstack/react-query'
import { dueDateText, type SubscriptionDetail } from '@vento/shared'
import { LoaderCircleIcon } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Sheet } from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { type Guard, SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { SALES_TOAST } from '@/features/sales/sales-toast'
import { invalidateSales } from '@/features/sales/units/units-queries'
import { SheetFrame } from '@/features/team/sheet-frame'
import { focusOnOpen } from '@/features/vendors/open-focus'
import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@/lib/api-errors'
import { useOnline } from '@/lib/connection'
import { errorReason } from '@/lib/error-data'
import { client } from '@/lib/orpc'
import { extendDateProblem, extendWindow } from './extend-values'

type Props = { open: boolean; s: SubscriptionDetail; onClose: () => void }

/**
 * Extend offer (pattern: side sheet, plan §8): the new date (up to one offer period, before the
 * first instalment, refused inline), **Why?**, and "Email the new letter" (on). The deposit's due
 * date moves with it and the letter's next version is issued. Toast "Offer extended to 21 Dec".
 */
export function ExtendOfferSheet({ open, s, onClose }: Props) {
  const guard: Guard = useRef(null)
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (next || (guard.current && !guard.current())) return
        onClose()
      }}
    >
      <SheetFrame
        onOpenAutoFocus={focusOnOpen('input[type="date"]')}
        title="Extend offer"
        description={`${s.number} · ${s.buyer.name} · offer until ${dueDateText(s.offer.validUntil)}`}
      >
        {open && <ExtendForm s={s} guard={guard} onClose={onClose} />}
      </SheetFrame>
    </Sheet>
  )
}

function ExtendForm({ s, guard, onClose }: Omit<Props, 'open'> & { guard: Guard }) {
  const id = useId()
  const online = useOnline()
  const queryClient = useQueryClient()
  const span = extendWindow(s)
  const [until, setUntil] = useState(span.possible ? span.max : '')
  const [reason, setReason] = useState('')
  const [email, setEmail] = useState(true)
  const [problems, setProblems] = useState<{ until?: string; reason?: string; form?: string }>({})
  const [pending, setPending] = useState(false)
  const dirty = reason.trim() !== '' || until !== (span.possible ? span.max : '')
  const discard = useDiscard(dirty, guard, onClose)

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (pending) return
    const dateProblem = extendDateProblem(until, span, s.plan.firstInstalmentOn)
    const reasonProblem = reason.trim().length < 3 ? 'Say why, in a few words' : undefined
    if (dateProblem || reasonProblem) {
      setProblems({ until: dateProblem ?? undefined, reason: reasonProblem })
      document.getElementById(dateProblem ? `${id}-until` : `${id}-reason`)?.focus()
      return
    }
    if (!online) return setProblems({ form: OFFLINE_SAVE_ERROR })
    setPending(true)
    setProblems({})
    try {
      await client.sales.subscriptions.extendOffer({
        id: s.id,
        expectedVersion: s.version,
        until,
        reason: reason.trim(),
        emailLetter: email,
      })
      invalidateSales(queryClient)
      discard.saved()
      toast.success(`Offer extended to ${dueDateText(until).replace(/ \d{4}$/, '')}`, SALES_TOAST)
      onClose()
    } catch (error) {
      const why = errorReason(error)
      const onDate =
        why === 'extend_past_first_instalment' || why === 'extend_too_far' || why === 'date_in_past'
      setProblems(onDate ? { until: apiErrorMessage(error) } : { form: apiErrorMessage(error) })
      if (why === 'stale') invalidateSales(queryClient)
    } finally {
      setPending(false)
    }
  }

  if (!span.possible) {
    return (
      <p role="status" className="text-[13px] text-muted-foreground">
        The first instalment is due the day after the offer ends, so the offer can't move later.
      </p>
    )
  }
  return (
    <form id={id} noValidate onSubmit={submit} className="flex min-h-full flex-col gap-4">
      <Field data-invalid={!!problems.until}>
        <FieldLabel htmlFor={`${id}-until`}>New date</FieldLabel>
        <Input
          id={`${id}-until`}
          type="date"
          name="until"
          min={span.min}
          max={span.max}
          value={until}
          onChange={(e) => setUntil(e.target.value)}
          aria-invalid={!!problems.until}
          aria-describedby={`${id}-until-hint ${id}-until-error`}
          className="tabular-nums sm:w-48"
        />
        <FieldDescription id={`${id}-until-hint`}>
          Up to {dueDateText(span.max)}. The deposit is then due by this date.
        </FieldDescription>
        <FieldError id={`${id}-until-error`}>{problems.until}</FieldError>
      </Field>
      <Field data-invalid={!!problems.reason}>
        <FieldLabel htmlFor={`${id}-reason`}>Why?</FieldLabel>
        <Textarea
          id={`${id}-reason`}
          name="reason"
          rows={3}
          maxLength={300}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          aria-invalid={!!problems.reason}
          aria-describedby={`${id}-reason-error`}
          placeholder="e.g. Buyer's bank transfer is on its way"
        />
        <FieldError id={`${id}-reason-error`}>{problems.reason}</FieldError>
      </Field>
      <label
        htmlFor={`${id}-email`}
        className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-[13px]"
      >
        Email the new letter to {s.buyer.name}
        <Switch id={`${id}-email`} checked={email} onCheckedChange={setEmail} />
      </label>
      <SheetFooter>
        {problems.form && (
          <p role="alert" className="text-[13px] text-destructive">
            {problems.form}
          </p>
        )}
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
            Extend offer
          </Button>
        </div>
      </SheetFooter>
      {discard.dialog}
    </form>
  )
}
