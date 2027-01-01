import type { ReceiptDraft, TransferNoticeItem } from '@vento/shared'
import { Checkbox } from '@vento/ui/ui/checkbox'
import { ArrowRightLeftIcon } from 'lucide-react'
import { fid } from './field-bits'
import { noticeLines, seenWords } from './notice-start'
import type { RecordValues } from './record-values'

/** Over the fields: whose transfer this is, and the amount they said when it differs. */
export function NoticeLine({
  n,
  d,
  values,
}: {
  n: TransferNoticeItem
  d: ReceiptDraft
  values: RecordValues
}) {
  const [head, ...rest] = noticeLines(n, values, d)
  return (
    <div
      aria-live="polite"
      className="flex items-start gap-2.5 rounded-[10px] border bg-muted/40 px-3.5 py-2.5 text-[13px]"
    >
      <ArrowRightLeftIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <span className="flex flex-col gap-0.5">
        <span className="font-medium">{head}</span>
        {rest.map((line) => (
          <span key={line} className="text-muted-foreground">
            {line}
          </span>
        ))}
      </span>
    </div>
  )
}

/**
 * The one extra tick a receipt from a notice needs (plan §3 rule 7): Finance has looked in the
 * bank. It names the amount being recorded and the account picked, so it changes as they do.
 */
export function NoticeTick({
  d,
  values,
  checked,
  error,
  onChange,
}: {
  d: ReceiptDraft
  values: RecordValues
  checked: boolean
  error?: string
  onChange: (checked: boolean) => void
}) {
  const id = fid('seenInBank')
  return (
    <div className="flex flex-col gap-1">
      <label
        htmlFor={id}
        className="flex min-h-11 cursor-pointer items-center gap-3 rounded-[10px] border px-3.5 py-2.5 font-medium text-[13px] tabular-nums has-[[data-state=checked]]:border-primary md:min-h-10"
      >
        <Checkbox
          id={id}
          name="seenInBank"
          checked={checked}
          onCheckedChange={(v) => onChange(v === true)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
        />
        {seenWords(d, values)}
      </label>
      {error && (
        <p id={`${id}-error`} className="text-[13px] text-destructive leading-snug">
          {error}
        </p>
      )}
    </div>
  )
}
