import {
  Decimal,
  FX_RATE_SOURCE_LABELS,
  FX_RATE_SOURCES,
  type FxRateSource,
  type ReceiptDraft,
} from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { Input } from '@vento/ui/ui/input'
import { Textarea } from '@vento/ui/ui/textarea'
import { LoaderCircleIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { common, Field } from './field-bits'
import { baseOf, type Fx, type FxBase, fxOf, typedRate } from './fx-base'
import { FxEdited, FxLine, SYMBOLS } from './fx-line'
import { CBN_CHECK_FAILED, type OfferedFx } from './use-offered-fx'

type Props = {
  /** The plan's currency and the last rate used for it (Record receipt's draft, or a refund's). */
  d: Pick<ReceiptDraft, 'currency' | 'lastRate'>
  today: string
  fx: Fx
  problems: Record<string, string>
  onChange: (fx: Fx) => void
  /**
   * Record receipt (Finance slice 7): the rate offered for the received-on day, CBN first, and
   * what was said when it changed. Left out (a refund), the last rate used is the offer, as
   * before: no Edited, no CBN.
   */
  offered?: OfferedFx
}

/**
 * A foreign plan's rate. With a rate offered it reads as one line ("₦1,975/£ · CBN · Thu 31 Dec
 * 2026 · Edit", or "… · Last rate used, 7 Dec · Edit"); **Edit** opens the rate, source, date and
 * an optional Why? (kept in the receipt's note), and on Record receipt a rate that isn't the one
 * offered says **Edited**. With none, or a problem, the fields are open.
 */
export function FxFields({ d, today, fx, problems, onChange, offered }: Props) {
  const base = offered ? offered.base : baseOf(null, d.lastRate)
  const wrong = Boolean(problems['fx.rate'] || problems['fx.source'] || problems['fx.date'])
  const [editing, setEditing] = useState(base === null)
  const rateRef = useRef<HTMLInputElement>(null)
  const open = editing || wrong
  const set = (patch: Partial<Fx>) => onChange({ ...fx, ...patch })
  const focusRate = () => requestAnimationFrame(() => rateRef.current?.focus())
  const symbol = SYMBOLS[d.currency]
  return (
    <>
      {/* One polite region for both the line and the fields, so a change is said once. */}
      {offered && (
        <p aria-live="polite" className="sr-only">
          {offered.announce}
        </p>
      )}
      {!open && base ? (
        <FxLine
          base={base}
          fx={fx}
          symbol={symbol}
          onEdit={() => {
            setEditing(true)
            focusRate()
          }}
        />
      ) : (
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
                  ref={rateRef}
                  inputMode="decimal"
                  value={fx.rate}
                  placeholder="e.g. 1960"
                  onChange={(e) => {
                    const rate = e.target.value.replace(/[^\d.]/g, '')
                    set(offered ? withSource(fx, rate, offered.base) : { rate })
                  }}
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
          {offered && (
            <FxEdited
              base={base}
              fx={fx}
              onReset={() => {
                onChange(fxOf(base, today, fx.why))
                focusRate()
              }}
            />
          )}
          {base && (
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
      )}
      {offered && <FxCheck offered={offered} />}
    </>
  )
}

/**
 * A rate typed over the CBN one isn't CBN's any more: Source empties so the person picks one;
 * typed back to the CBN figure, it is CBN's again, with its date.
 */
function withSource(fx: Fx, rate: string, base: FxBase | null): Partial<Fx> {
  if (base?.kind !== 'cbn') return { rate }
  if (sameRate(rate, base.rate)) return { rate, source: base.source, date: base.date }
  return fx.source === base.source ? { rate, source: '' } : { rate }
}

const sameRate = (a: string, b: string) => {
  const typed = typedRate({ rate: a })
  return typed !== null && new Decimal(typed).eq(b)
}

/** "Checking the CBN rate for 10 Dec…" while Record waits; a failed check, said in amber. */
function FxCheck({ offered }: { offered: OfferedFx }) {
  if (offered.checking) {
    return (
      <p className="-mt-3 flex items-center gap-1.5 text-muted-foreground text-xs">
        <LoaderCircleIcon
          aria-hidden
          className="size-3.5 animate-spin motion-reduce:animate-none"
        />
        {offered.checking}
      </p>
    )
  }
  if (offered.failed) {
    return <p className="-mt-3 text-status-amber-fg text-xs">{CBN_CHECK_FAILED}</p>
  }
  return null
}
