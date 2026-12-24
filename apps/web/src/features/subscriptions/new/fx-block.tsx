import {
  CURRENCY_SYMBOLS,
  type Currency,
  FX_RATE_SOURCE_LABELS,
  FX_RATE_SOURCES,
  type FxRateSource,
  type SubscriptionDraft,
} from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { Field, FieldDescription, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Input } from '@vento/ui/ui/input'
import { useId } from 'react'
import { rateWords } from '../subscription-words'
import type { Problems, Sale, SaleValues } from './sale-values'

type Props = {
  d: SubscriptionDraft
  currency: Exclude<Currency, 'NGN'>
  value: SaleValues['fx']
  onChange: (fx: SaleValues['fx']) => void
  sale: Sale
  problems: Problems
}

/**
 * The FX block (plan question 4): "FX rate · 1 GBP =" in naira, its source and date, pre-filled
 * from the last rate the organization used ("Last used ₦1,960/£ · CBN · 7 Dec 2026"). A rate far
 * from that one goes for approval (owner decision A), and the line says so.
 */
export function FxBlock({ d, currency, value: v, onChange, sale, problems }: Props) {
  const id = useId()
  const last = d.lastRates[currency]
  const set = (patch: Partial<SaleValues['fx']>) => onChange({ ...v, ...patch })
  return (
    <fieldset className="flex flex-col gap-3 rounded-[10px] border p-3.5">
      <legend className="px-1 font-medium text-sm">Exchange rate</legend>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto_auto]">
        <Field data-invalid={!!problems.fxRate}>
          <FieldLabel htmlFor={`${id}-rate`}>FX rate · 1 {currency} =</FieldLabel>
          <div className="relative">
            <span
              aria-hidden
              className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-3 text-muted-foreground text-sm"
            >
              ₦
            </span>
            <Input
              id={`${id}-rate`}
              inputMode="decimal"
              autoComplete="off"
              value={v.rate}
              placeholder="1960"
              onChange={(e) => set({ rate: e.target.value.replace(/[^\d.]/g, '') })}
              aria-invalid={!!problems.fxRate}
              aria-describedby={`${id}-rate-hint ${id}-rate-error`}
              className="pl-7 tabular-nums"
            />
          </div>
          <FieldError id={`${id}-rate-error`}>{problems.fxRate}</FieldError>
        </Field>
        <Field data-invalid={!!problems.fxSource} className="sm:w-32">
          <FieldLabel htmlFor={`${id}-source`}>Source</FieldLabel>
          <NativeSelect
            id={`${id}-source`}
            value={v.source}
            onChange={(e) => set({ source: e.target.value as FxRateSource | '' })}
            aria-invalid={!!problems.fxSource}
          >
            <option value="">Choose</option>
            {FX_RATE_SOURCES.map((s) => (
              <option key={s} value={s}>
                {FX_RATE_SOURCE_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
          <FieldError>{problems.fxSource}</FieldError>
        </Field>
        <Field data-invalid={!!problems.fxDate} className="sm:w-40">
          <FieldLabel htmlFor={`${id}-date`}>Rate date</FieldLabel>
          <Input
            id={`${id}-date`}
            type="date"
            max={d.today}
            value={v.date}
            onChange={(e) => set({ date: e.target.value })}
            aria-invalid={!!problems.fxDate}
            className="tabular-nums"
          />
          <FieldError>{problems.fxDate}</FieldError>
        </Field>
      </div>
      <FieldDescription id={`${id}-rate-hint`} aria-live="polite">
        {sale.fxOff && last
          ? `This rate is ${sale.fxOff}% off the last one used (${rateWords(currency, last)}), so the sale goes for approval.`
          : last
            ? `Last used ${rateWords(currency, last)}. Instalments stay fixed in ${currency}.`
            : `Instalments stay fixed in ${currency}. Prices show ≈ ${CURRENCY_SYMBOLS.NGN} beside them.`}
      </FieldDescription>
    </fieldset>
  )
}
