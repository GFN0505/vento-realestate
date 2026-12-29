import { moneyText } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { CircleCheckIcon, LoaderCircleIcon, SendIcon, TriangleAlertIcon } from 'lucide-react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import type { Footer } from './bill-values'
import { BILLS_COPY, differsByText } from './bills-words'

export type SaveIntent = 'draft' | 'send'

type Props = {
  footer: Footer
  invoiceTotal: string
  pending: SaveIntent | null
  error: unknown
  /** Why Send for approval is off (no invoice attached, uploads still going), else null. */
  sendOff: string | null
  sendLabel: string
  onDraft: () => void
}

/** "Lines ₦21,070,000.00 · Invoice ₦21,070,000.00 · Matches", or what differs (rule 8). */
function MatchLine({ footer, invoiceTotal }: { footer: Footer; invoiceTotal: string }) {
  if (footer.kind === 'too_large') {
    return (
      <span className="flex items-center gap-1.5 text-destructive">
        <TriangleAlertIcon aria-hidden className="size-4 shrink-0" />
        <span>{BILLS_COPY.tooLarge}</span>
      </span>
    )
  }
  const lines = `Lines ${moneyText(footer.lines, 'NGN')}`
  if (footer.kind === 'empty') {
    return (
      <span className="text-muted-foreground">{lines} · type the invoice total to check it</span>
    )
  }
  const invoice = `Invoice ${moneyText(invoiceTotal.trim(), 'NGN')}`
  if (footer.kind === 'matches') {
    return (
      <span className="flex items-center gap-1.5">
        <CircleCheckIcon aria-hidden className="size-4 shrink-0 text-status-emerald-fg" />
        <span>
          {lines} · {invoice} ·{' '}
          <span className="font-semibold text-status-emerald-fg">Matches</span>
        </span>
      </span>
    )
  }
  const rounding = footer.kind === 'rounding'
  return (
    <span className="flex items-center gap-1.5">
      <TriangleAlertIcon
        aria-hidden
        className={cn('size-4 shrink-0', rounding ? 'text-status-amber-fg' : 'text-destructive')}
      />
      <span>
        {lines} · {invoice} ·{' '}
        <span
          className={cn('font-semibold', rounding ? 'text-status-amber-fg' : 'text-destructive')}
        >
          {differsByText(footer.difference)}
          {rounding && ' · posted as rounding'}
        </span>
      </span>
    </span>
  )
}

/**
 * The lines against the invoice, live, then **Save draft** and **Send for approval** (the
 * form's submit), with the last refusal above them. Phones: a sticky bar above the tabs.
 * Offline both are off and say why; what was typed stays.
 */
export function BillFooter({
  footer,
  invoiceTotal,
  pending,
  error,
  sendOff,
  sendLabel,
  onDraft,
}: Props) {
  const online = useOnline()
  const busy = pending !== null
  return (
    <div className="flex flex-col gap-3 max-md:fixed max-md:inset-x-0 max-md:bottom-(--tabbar-height) max-md:z-30 max-md:border-t max-md:bg-background/95 max-md:px-4 max-md:py-2">
      <SaveErrorAlert error={error} />
      <p aria-live="polite" className="flex text-[13px] tabular-nums md:justify-end">
        <MatchLine footer={footer} invoiceTotal={invoiceTotal} />
      </p>
      {!online && <p className="text-muted-foreground text-xs">{BILLS_COPY.offline}</p>}
      {online && sendOff && (
        <p className="text-muted-foreground text-xs md:text-right">{sendOff}</p>
      )}
      <div className="flex gap-2 md:justify-end">
        <Button
          type="button"
          variant="outline"
          onClick={onDraft}
          disabled={busy || !online}
          aria-busy={pending === 'draft' || undefined}
          className="max-md:h-11 max-md:flex-1"
        >
          {pending === 'draft' && <LoaderCircleIcon aria-hidden className="animate-spin" />}
          {BILLS_COPY.saveDraft}
        </Button>
        <Button
          type="submit"
          disabled={busy || !online || sendOff !== null}
          aria-busy={pending === 'send' || undefined}
          className="max-md:h-11 max-md:flex-[2]"
        >
          {pending === 'send' ? (
            <LoaderCircleIcon aria-hidden className="animate-spin" />
          ) : (
            <SendIcon aria-hidden />
          )}
          {sendLabel}
        </Button>
      </div>
    </div>
  )
}
