import {
  type FxCurrency,
  noRateInWindowText,
  RATE_LOOKBACK_DAYS,
  type RevaluationPreview,
} from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { Button } from '@vento/ui/ui/button'
import { CircleAlertIcon, PlusIcon } from 'lucide-react'
import { rateText } from '../fx/fx-words'
import { noRateViewOnlyText, REVALUATION_COPY } from './revaluation-words'
import { addButtonId } from './use-revaluation-follow-ups'

type Rate = RevaluationPreview['rates'][number]

type Props = {
  preview: Pick<RevaluationPreview, 'rates' | 'on'>
  /** **Change**: the rate picked for a currency (kept in the address). */
  onPick: (currency: FxCurrency, rateId: string) => void
  /** Add rate for a missing currency; null without Accounting create. */
  onAdd: ((currency: FxCurrency) => void) | null
}

/**
 * The closing rate per currency (plan §7 "Rates bar"): "GBP · ₦1,975.00 · CBN · Fri 30 Oct 2026",
 * with **Change** when the date's window has more than one live rate. A currency with none says
 * so in amber, with **Add GBP rate**.
 */
export function RatesBar({ preview, onPick, onAdd }: Props) {
  if (preview.rates.length === 0) return null
  return (
    <section aria-labelledby="reval-rates" className="rounded-[12px] border bg-card">
      <h2
        id="reval-rates"
        className="border-b px-4 py-3 font-heading font-semibold text-[15px] sm:px-5"
      >
        {REVALUATION_COPY.rates}
      </h2>
      <ul aria-label={REVALUATION_COPY.rates} className="flex flex-col divide-y">
        {preview.rates.map((r) => (
          <RateRow key={r.currency} r={r} on={preview.on} onPick={onPick} onAdd={onAdd} />
        ))}
      </ul>
    </section>
  )
}

function RateRow({ r, on, onPick, onAdd }: { r: Rate; on: string } & Omit<Props, 'preview'>) {
  const chosen = r.chosen
  const selectId = `reval-rate-${r.currency}`
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
      <div className="flex min-w-0 items-baseline gap-3">
        <span className="w-9 shrink-0 font-semibold text-muted-foreground text-xs uppercase tracking-[0.04em]">
          {r.currency}
        </span>
        {chosen ? (
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <span className="font-semibold tabular-nums">{rateText(chosen.rate)}</span>
            <span className="text-[13px] text-muted-foreground tabular-nums">{chosen.label}</span>
          </span>
        ) : (
          <span className="flex items-center gap-1.5 font-medium text-[13px] text-status-amber-fg">
            <CircleAlertIcon aria-hidden className="size-4 shrink-0" />
            {onAdd
              ? noRateInWindowText(r.currency, on, RATE_LOOKBACK_DAYS)
              : noRateViewOnlyText(r.currency)}
          </span>
        )}
      </div>
      {chosen && r.options.length > 1 && (
        // Phones: the label above a full-width select, so the rate's date is never cut off.
        <div className="flex gap-1.5 max-sm:w-full max-sm:flex-col sm:items-center sm:gap-2">
          <label htmlFor={selectId} className="font-medium text-[13px]">
            {REVALUATION_COPY.change}
            <span className="sr-only"> the {r.currency} rate</span>
          </label>
          <NativeSelect
            id={selectId}
            name={`rate-${r.currency}`}
            value={chosen.id}
            onChange={(e) => onPick(r.currency, e.target.value)}
            className="max-sm:h-11 max-sm:w-full sm:w-80"
          >
            {r.options.map((o) => (
              <option key={o.id} value={o.id}>
                {rateText(o.rate)} · {o.label}
              </option>
            ))}
          </NativeSelect>
        </div>
      )}
      {!chosen && onAdd && (
        <Button
          id={addButtonId(r.currency)}
          variant="outline"
          size="sm"
          onClick={() => onAdd(r.currency)}
          className="max-md:h-11 max-sm:w-full"
        >
          <PlusIcon aria-hidden />
          Add {r.currency} rate
        </Button>
      )}
    </li>
  )
}
