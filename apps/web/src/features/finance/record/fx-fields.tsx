import {
  dueDateText,
  FX_RATE_SOURCE_LABELS,
  FX_RATE_SOURCES,
  type FxRateSource,
  type ReceiptDraft,
} from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { Input } from '@vento/ui/ui/input'
import { Textarea } from '@vento/ui/ui/textarea'
import { useState } from 'react'
import { groupedRate } from './aml-preview'
import { common, Field } from './field-bits'
import type { RecordValues } from './record-values'

const SYMBOLS = { NGN: '₦', USD: '$', GBP: '£', EUR: '€' } as const

type Fx = NonNullable<RecordValues['fx']>

type Props = {
  /** The plan's currency and the last rate used for it (Record receipt's draft, or a refund's). */
  d: Pick<ReceiptDraft, 'currency' | 'lastRate'>
  today: string
  fx: Fx
  problems: Record<string, string>
  onChange: (fx: Fx) => void
}

/**
 * A foreign plan's rate. With a rate carried over it reads as one line ("₦1,960/£ · CBN · 13 Dec
 * 2026 · Last rate used, 7 Dec · Edit"); **Edit** opens the rate, source, date and an optional
 * Why? (kept in the receipt's note). With none, or a problem, the fields are open.
 */
export function FxFields({ d, today, fx, problems, onChange }: Props) {
  const wrong = Boolean(problems['fx.rate'] || problems['fx.source'] || problems['fx.date'])
  const [editing, setEditing] = useState(d.lastRate === null)
  const open = editing || wrong
  const set = (patch: Partial<Fx>) => onChange({ ...fx, ...patch })
  const symbol = SYMBOLS[d.currency]
  if (!open && d.lastRate) {
    const source = fx.source ? FX_RATE_SOURCE_LABELS[fx.source] : 'No source'
    return (
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[10px] border px-3.5 py-2.5 text-[13px]">
        <span className="font-semibold tabular-nums">
          ₦{groupedRate(fx.rate)}/{symbol}
        </span>
        <span className="text-muted-foreground tabular-nums">
          {source} · {dueDateText(fx.date)}
        </span>
        <span className="text-muted-foreground text-xs">
          Last rate used, {dueDateText(d.lastRate.date).replace(/ \d{4}$/, '')}
        </span>
        <button
          type="button"
          onClick={() => setEditing(true)}
          aria-label="Edit the exchange rate"
          className="ml-auto inline-flex min-h-11 items-center rounded-sm px-2 font-semibold text-link outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-8"
        >
          Edit
        </button>
      </div>
    )
  }
  return (
    <fieldset className="flex flex-col gap-3 rounded-[10px] border p-3.5">
      <legend className="px-1 font-medium text-sm">Exchange rate</legend>
      <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-[1fr_8rem_10rem]">
        <Field id="fx.rate" label={`FX rate · 1 ${d.currency} =`} error={problems['fx.rate']}>
          <div className="relative">
            <span
              aria-hidden
              className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-3 text-muted-foreground text-sm"
            >
              ₦
            </span>
            <Input
              {...common('fx.rate', problems['fx.rate'])}
              inputMode="decimal"
              value={fx.rate}
              placeholder="e.g. 1960"
              onChange={(e) => set({ rate: e.target.value.replace(/[^\d.]/g, '') })}
              className="h-11 pl-7 tabular-nums"
            />
          </div>
        </Field>
        <Field id="fx.source" label="Source" error={problems['fx.source']}>
          <NativeSelect
            {...common('fx.source', problems['fx.source'])}
            value={fx.source}
            onChange={(e) => set({ source: e.target.value as FxRateSource | '' })}
            className="h-11"
          >
            <option value="">Choose</option>
            {FX_RATE_SOURCES.map((s) => (
              <option key={s} value={s}>
                {FX_RATE_SOURCE_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id="fx.date" label="Rate date" error={problems['fx.date']}>
          <Input
            {...common('fx.date', problems['fx.date'])}
            type="date"
            max={today}
            value={fx.date}
            onChange={(e) => set({ date: e.target.value })}
            className="h-11 tabular-nums"
          />
        </Field>
      </div>
      {d.lastRate && (
        <Field id="fx.why" label="Why? (optional)" hint="Kept in the receipt's note">
          <Textarea
            {...common('fx.why', undefined, true)}
            rows={2}
            maxLength={120}
            value={fx.why}
            placeholder="The bank's rate on the day"
            onChange={(e) => set({ why: e.target.value })}
          />
        </Field>
      )}
      <p className="text-muted-foreground text-xs">
        The plan stays in its own currency; the naira is for the books.
      </p>
    </fieldset>
  )
}
