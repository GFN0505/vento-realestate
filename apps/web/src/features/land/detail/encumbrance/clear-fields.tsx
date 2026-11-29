import type { Encumbrance } from '@vento/shared'
import { CircleAlertIcon, ShieldIcon } from 'lucide-react'
import { useId } from 'react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { todayInLagos } from '@/lib/format'
import { cn } from '@/lib/utils'
import {
  clearChainLine,
  ENCUMBRANCE_COPY,
  encumbranceTitle,
  encumbranceTone,
  sinceText,
} from '../../encumbrance-words'

export type ClearValues = { clearedOn: string; note: string }

/** The encumbrance being cleared: "Court order FHC/L/CS/1182/2026 · since 4 Nov 2026". */
export function ClearingWhat({ enc }: { enc: Encumbrance }) {
  const tone = encumbranceTone(enc.blocksSales)
  return (
    <div
      className={cn(
        'flex flex-col gap-0.5 rounded-[10px] border px-3.5 py-3 text-[13px]',
        tone === 'rose'
          ? 'border-status-rose-border bg-status-rose-bg'
          : 'border-status-amber-border bg-status-amber-bg',
      )}
    >
      <span className="font-semibold">
        {encumbranceTitle(enc.type, enc.reference)} · {sinceText(enc.servedOn)}
      </span>
      {enc.claimant && <span className="text-muted-foreground">{enc.claimant}</span>}
    </div>
  )
}

/**
 * "Recorded in error" fills an empty note, else goes on a new line after what's there, so
 * nothing typed is lost. Pressed twice, it isn't repeated.
 */
export function withRecordedInError(note: string): string {
  const phrase = ENCUMBRANCE_COPY.recordedInError
  const trimmed = note.trimEnd()
  if (!trimmed) return phrase
  if (trimmed.split('\n').some((line) => line.trim() === phrase)) return note
  return `${trimmed}\n${phrase}`
}

/** Cleared on (today) and Note, with a quiet "Recorded in error" chip that fills it. */
export function ClearDateAndNote({
  enc,
  values,
  errors,
  onChange,
  onNoteBlur,
}: {
  enc: Encumbrance
  values: ClearValues
  errors: Partial<Record<keyof ClearValues, string>>
  onChange: (patch: Partial<ClearValues>) => void
  onNoteBlur: () => void
}) {
  const id = useId()
  return (
    <>
      <Field data-invalid={!!errors.clearedOn} className="sm:max-w-[calc(50%-0.5rem)]">
        <FieldLabel htmlFor={`${id}-on`}>Cleared on</FieldLabel>
        <Input
          id={`${id}-on`}
          name="clearedOn"
          type="date"
          min={enc.servedOn}
          max={todayInLagos()}
          value={values.clearedOn}
          onChange={(event) => onChange({ clearedOn: event.target.value })}
          aria-invalid={!!errors.clearedOn}
          aria-describedby={errors.clearedOn ? `${id}-on-error` : undefined}
          className="tabular-nums"
        />
        <FieldError id={`${id}-on-error`}>{errors.clearedOn}</FieldError>
      </Field>
      <Field data-invalid={!!errors.note}>
        <div className="flex items-center justify-between gap-2">
          <FieldLabel htmlFor={`${id}-note`}>
            Note <span className="font-normal text-muted-foreground">(optional)</span>
          </FieldLabel>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onChange({ note: withRecordedInError(values.note) })}
            className="h-7 rounded-full px-2.5 text-xs max-md:h-9"
          >
            {ENCUMBRANCE_COPY.recordedInError}
          </Button>
        </div>
        <Textarea
          id={`${id}-note`}
          name="note"
          rows={3}
          maxLength={1000}
          value={values.note}
          onChange={(event) => onChange({ note: event.target.value })}
          onBlur={onNoteBlur}
          placeholder="e.g. Claim struck out; no appeal filed within 30 days"
          aria-invalid={!!errors.note}
          aria-describedby={errors.note ? `${id}-note-error` : undefined}
        />
        <FieldError id={`${id}-note-error`}>{errors.note}</FieldError>
      </Field>
    </>
  )
}

/** Who approves, from `approvals.preview`; a blocked preview is an alert and sending is off. */
export function ClearApprovers({
  loading,
  chain,
  blocked,
  blocksSales,
}: {
  loading: boolean
  chain: string | null
  blocked: string | null
  blocksSales: boolean
}) {
  if (blocked) {
    return (
      <Alert variant="destructive">
        <CircleAlertIcon aria-hidden />
        <AlertDescription>{blocked}</AlertDescription>
      </Alert>
    )
  }
  if (loading) return <Skeleton className="h-10 w-full rounded-[10px]" />
  if (!chain) return null
  return (
    <p className="flex items-start gap-2 rounded-[10px] bg-muted/50 px-3.5 py-3 text-[13px]">
      <ShieldIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      {clearChainLine(chain, blocksSales)}
    </p>
  )
}
