import { type Currency, dueDateText, moneyText } from '@vento/shared'
import { LoaderCircleIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { Sale } from './sale-values'

type Props = {
  sale: Sale | null
  currency: Currency
  first: boolean
  last: boolean
  approval: boolean
  pending: boolean
  online: boolean
  onBack: () => void
  onNext: () => void
  onCancel: () => void
}

/**
 * Pinned under every step (spec *New subscription*): Total payable, Deposit with its due date, First instalment,
 * then Cancel, Back and Next (or **Create subscription** / **Send for approval** on Review). The figures
 * keep their space while they're worked out, so nothing jumps.
 */
export function FlowFooter({
  sale,
  currency,
  first,
  last,
  approval,
  pending,
  online,
  onBack,
  onNext,
  onCancel,
}: Props) {
  const t = sale?.schedule?.totals ?? null
  const money = (v: string | null | undefined) => (v ? moneyText(v, currency) : '—')
  return (
    <div className="flex flex-col gap-3">
      <dl aria-live="polite" className="grid grid-cols-3 gap-2 text-[12px] leading-tight">
        <div className="flex min-w-0 flex-col gap-0.5">
          <dt className="truncate text-muted-foreground">Total payable</dt>
          <dd className="truncate font-semibold text-[13px] tabular-nums">{money(t?.total)}</dd>
        </div>
        <div className="flex min-w-0 flex-col gap-0.5">
          <dt className="truncate text-muted-foreground">Deposit</dt>
          <dd className="truncate font-semibold text-[13px] tabular-nums">
            {money(t?.deposit)}
            {t && (
              <span className="block font-normal text-muted-foreground text-xs">
                by {dueDateText(t.depositDueOn)}
              </span>
            )}
          </dd>
        </div>
        <div className="flex min-w-0 flex-col gap-0.5">
          <dt className="truncate text-muted-foreground">First instalment</dt>
          <dd className="truncate font-semibold text-[13px] tabular-nums">
            {t?.fullPayment
              ? 'None'
              : t?.firstInstalmentOn
                ? dueDateText(t.firstInstalmentOn)
                : '—'}
          </dd>
        </div>
      </dl>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          onClick={onCancel}
          className="text-muted-foreground max-md:h-11 max-md:px-2"
        >
          Cancel
        </Button>
        {!first && (
          <Button type="button" variant="outline" onClick={onBack} className="max-md:h-11">
            Back
          </Button>
        )}
        <Button
          type="button"
          onClick={onNext}
          disabled={pending || (last && !online)}
          aria-busy={pending || undefined}
          className="ml-auto max-md:h-11 max-md:flex-1"
        >
          {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
          {last ? (approval ? 'Send for approval' : 'Create subscription') : 'Next'}
        </Button>
      </div>
    </div>
  )
}
