import {
  CBN_SOURCE_HELP,
  FX_RATE_SOURCE_LABELS,
  FX_RATE_SOURCES,
  type FxRateRow,
  fxDayText,
  fxSourceLabel,
} from '@vento/shared'
import { Input } from '@vento/ui/ui/input'
import { Textarea } from '@vento/ui/ui/textarea'
import type { Ref } from 'react'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import { RadioChips } from '@/features/vendors/pick-chips'
import { FX_ORDER, RATE_PLACEHOLDER } from './fx-words'
import { cleanRate, RATE_FORM_ID, type RateValues } from './rate-values'

const fid = (key: string) => `${RATE_FORM_ID}-${key}`
const common = (key: string, error?: string, hint = false) => ({
  id: fid(key),
  name: key,
  autoComplete: 'off',
  ...describedBy(fid(key), error, hint),
})

const CURRENCY_NAMES = { USD: 'US dollar', GBP: 'Pound', EUR: 'Euro' } as const

type Props = {
  /** Correct: the rate it corrects (currency, day and source stay). Null to add. */
  row: FxRateRow | null
  values: RateValues
  problems: Record<string, string>
  today: string
  rateRef: Ref<HTMLInputElement>
  onChange: (patch: Partial<RateValues>) => void
}

/** Currency, Date, Rate (₦ per 1), Source with which CBN figure to copy, and a note. */
export function RateFields({ row, values: v, problems, today, rateRef, onChange }: Props) {
  return (
    <div className="flex flex-col gap-5">
      {row ? (
        <dl className="grid grid-cols-3 gap-3 rounded-[10px] border bg-muted/30 px-3.5 py-3 text-[13px]">
          <Fact term="Currency" value={row.currency} />
          <Fact term="Date" value={fxDayText(row.date)} />
          <Fact term="Source" value={fxSourceLabel(row.source)} />
        </dl>
      ) : (
        <>
          <RadioChips
            id={fid('currency')}
            legend="Currency"
            options={FX_ORDER.map((c) => ({
              value: c,
              label: (
                <>
                  {c}
                  <span className="sr-only"> ({CURRENCY_NAMES[c]})</span>
                </>
              ),
            }))}
            value={v.currency}
            onChange={(currency) => onChange({ currency })}
            error={problems.currency}
          />
          <LabeledField id={fid('date')} label="Date" error={problems.date}>
            <Input
              {...common('date', problems.date)}
              type="date"
              max={today}
              value={v.date}
              onChange={(e) => onChange({ date: e.target.value })}
              className="h-11 tabular-nums sm:w-48"
            />
          </LabeledField>
        </>
      )}
      <LabeledField id={fid('rate')} label={`Rate (₦ per 1 ${v.currency})`} error={problems.rate}>
        <div className="relative sm:w-56">
          <span
            aria-hidden
            className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-3 text-muted-foreground text-sm"
          >
            ₦
          </span>
          <Input
            {...common('rate', problems.rate)}
            ref={rateRef}
            inputMode="decimal"
            enterKeyHint="done"
            value={v.rate}
            placeholder={RATE_PLACEHOLDER[v.currency]}
            onChange={(e) => onChange({ rate: cleanRate(e.target.value) })}
            className="h-11 pl-7 font-semibold text-base tabular-nums"
          />
        </div>
      </LabeledField>
      {!row && (
        <div className="flex flex-col gap-1.5">
          <RadioChips
            id={fid('source')}
            legend="Source"
            options={FX_RATE_SOURCES.map((s) => ({ value: s, label: FX_RATE_SOURCE_LABELS[s] }))}
            value={v.source}
            onChange={(source) => onChange({ source })}
            error={problems.source}
          />
          <p className="text-muted-foreground text-xs leading-relaxed">{CBN_SOURCE_HELP}</p>
        </div>
      )}
      <LabeledField id={fid('note')} label="Note (optional)" error={problems.note}>
        <Textarea
          {...common('note', problems.note)}
          rows={2}
          maxLength={200}
          value={v.note}
          placeholder={row ? 'Why it changed' : 'e.g. NFEM rate, 4pm'}
          onChange={(e) => onChange({ note: e.target.value })}
        />
      </LabeledField>
    </div>
  )
}

function Fact({ term, value }: { term: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-muted-foreground text-xs">{term}</dt>
      <dd className="truncate font-medium tabular-nums">{value}</dd>
    </div>
  )
}
