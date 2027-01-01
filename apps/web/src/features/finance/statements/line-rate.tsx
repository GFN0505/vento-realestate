import { useQuery } from '@tanstack/react-query'
import {
  CURRENCY_SYMBOLS,
  Decimal,
  FX_RATE_SOURCE_LABELS,
  FX_RATE_SOURCES,
  type FxRateSource,
  moneyText,
  type ReceiptFx,
  type StatementLineRow,
} from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { Input } from '@vento/ui/ui/input'
import { useCallback, useEffect, useId, useState } from 'react'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import { orpc } from '@/lib/orpc'

const RATE = /^\d{1,7}(\.\d{1,6})?$/

type Fields = { rate: string; source: FxRateSource | ''; date: string }

const sourceOf = (v: string): FxRateSource | '' => FX_RATE_SOURCES.find((s) => s === v) ?? ''

/** The rate as the API takes it, or null while it can't be read. */
export function rateOf(rate: string, source: FxRateSource | '', date: string): ReceiptFx | null {
  const r = rate.replace(/[,\s₦]/g, '')
  if (!RATE.test(r) || new Decimal(r).lte(0) || !source || !date) return null
  return { rate: r, source, date }
}

/**
 * A foreign account's rate for the receipt (plan §2 rule 7): pre-filled with the sale's offered
 * rate (the CBN rate, else the last one used) when it's dated on or before the bank's day, which
 * is the rate's latest date. Said in the currency's own terms: "₦ per £".
 */
export function LineRate({
  line,
  subscriptionId,
  onRate,
}: {
  line: StatementLineRow
  /** The sale matched to, whose offered rate fills the fields; none for a bank item. */
  subscriptionId?: string
  onRate: (fx: ReceiptFx | null) => void
}) {
  const id = useId()
  const draft = useQuery({
    ...orpc.finance.receipts.draft.queryOptions({
      input: { subscriptionId: subscriptionId ?? '' },
    }),
    enabled: subscriptionId !== undefined,
    staleTime: 60_000,
    retry: 1,
  })
  const offered = [draft.data?.cbnRate, draft.data?.lastRate].find(
    (r) => r && r.date <= line.lineOn,
  )
  const [fields, setFields] = useState<Fields>({ rate: '', source: '', date: line.lineOn })
  const [touched, setTouched] = useState(false)
  const day = line.lineOn
  // The rate goes up with each change; one dated after the bank's day isn't a rate yet.
  const take = useCallback(
    (next: Fields) => {
      setFields(next)
      onRate(next.date > day ? null : rateOf(next.rate, next.source, next.date))
    },
    [day, onRate],
  )
  // The offer fills the fields once, until the person types their own.
  useEffect(() => {
    if (touched || !offered) return
    take({ rate: new Decimal(offered.rate).toString(), source: offered.source, date: offered.date })
  }, [touched, offered, take])
  const change = (patch: Partial<Fields>) => {
    setTouched(true)
    take({ ...fields, ...patch })
  }
  const { rate, source, date } = fields
  const fx = rateOf(rate, source, date)
  const late = date > day
  const rateProblem = touched && rate && !fx ? 'Enter the rate, like 1960 or 1960.25' : null
  const symbol = CURRENCY_SYMBOLS[line.currency]
  return (
    <div className="grid gap-3 rounded-[10px] border p-3.5 sm:grid-cols-3">
      <LabeledField id={`${id}-rate`} label={`Rate (₦ per ${symbol})`} error={rateProblem}>
        <Input
          id={`${id}-rate`}
          name="fxRate"
          inputMode="decimal"
          autoComplete="off"
          value={rate}
          onChange={(e) => change({ rate: e.target.value })}
          {...describedBy(`${id}-rate`, rateProblem)}
          className="tabular-nums max-md:h-11"
        />
      </LabeledField>
      <LabeledField id={`${id}-source`} label="Source">
        <NativeSelect
          id={`${id}-source`}
          value={source}
          onChange={(e) => change({ source: sourceOf(e.target.value) })}
        >
          <option value="">Pick a source</option>
          {FX_RATE_SOURCES.map((s) => (
            <option key={s} value={s}>
              {FX_RATE_SOURCE_LABELS[s]}
            </option>
          ))}
        </NativeSelect>
      </LabeledField>
      <LabeledField
        id={`${id}-date`}
        label="Rate date"
        error={late ? "The rate's date can't be after the bank's day for this line." : null}
      >
        <Input
          id={`${id}-date`}
          type="date"
          name="fxDate"
          max={line.lineOn}
          value={date}
          onChange={(e) => change({ date: e.target.value })}
          {...describedBy(`${id}-date`, late ? 'late' : null)}
          className="max-md:h-11"
        />
      </LabeledField>
      <p
        aria-live="polite"
        className="text-[13px] text-muted-foreground tabular-nums sm:col-span-3"
      >
        {fx && !late
          ? `≈ ${moneyText(new Decimal(line.amount).times(fx.rate).toFixed(2), 'NGN')} at ₦${new Decimal(fx.rate).toString()}/${symbol}`
          : '\u00a0'}
      </p>
    </div>
  )
}
