import { FX_RATE_SOURCE_LABELS, FX_RATE_SOURCES, type FxRateSource, moneyText } from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { cn } from '@vento/ui/lib/utils'
import { Input } from '@vento/ui/ui/input'
import { RadioGroup, RadioGroupItem } from '@vento/ui/ui/radio-group'
import { MoneyInput } from '@/components/money-input'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import { byClass, type LineAccount } from './line-accounts'
import { type LineValues, ngnOf } from './line-values'

export const LINE_FORM_ID = 'opening-line'
const fid = (key: string) => `${LINE_FORM_ID}-${key}`
const common = (key: string, error?: string, hint = false) => ({
  id: fid(key),
  name: key,
  autoComplete: 'off',
  ...describedBy(fid(key), error, hint),
})

type Props = {
  values: LineValues
  set: (patch: Partial<LineValues>) => void
  problems: Record<string, string>
  accounts: readonly LineAccount[] | undefined
  account: LineAccount | undefined
}

/** Account (by code or name), Debit or Credit, and the amount in the account's own currency. */
export function AccountAmountFields({ values, set, problems, accounts, account }: Props) {
  const currency = account?.currency ?? 'NGN'
  return (
    <>
      <LabeledField
        id={fid('accountId')}
        label="Account"
        error={problems.accountId}
        hint="Accounts Vento Real Estate posts itself aren't listed."
      >
        <NativeSelect
          {...common('accountId', problems.accountId, true)}
          value={values.accountId}
          disabled={!accounts}
          onChange={(e) => set({ accountId: e.target.value })}
          className="h-11"
        >
          <option value="">{accounts ? 'Pick an account' : 'Loading accounts…'}</option>
          {byClass(accounts ?? []).map((g) => (
            <optgroup key={g.label} label={g.label}>
              {g.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} {a.name}
                  {a.currency ? ` · ${a.currency}` : ''}
                </option>
              ))}
            </optgroup>
          ))}
        </NativeSelect>
      </LabeledField>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[auto_1fr]">
        <SideField value={values.side} onChange={(side) => set({ side })} />
        <LabeledField
          id={fid('amount')}
          label={currency === 'NGN' ? 'Amount' : `Amount in ${currency}`}
          error={problems.amount}
        >
          <MoneyInput
            {...common('amount', problems.amount)}
            currency={currency}
            value={values.amount}
            onChange={(amount) => set({ amount })}
            className="h-11"
          />
        </LabeledField>
      </div>
    </>
  )
}

const sideChoice =
  'flex h-11 min-w-24 cursor-pointer items-center justify-center gap-2 rounded-[10px] border px-3 font-medium text-[13px] transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring has-[:focus-visible]:outline-solid'

function SideField({
  value,
  onChange,
}: {
  value: LineValues['side']
  onChange: (side: LineValues['side']) => void
}) {
  return (
    <div className="flex flex-col gap-1.5">
      {/* The other fields' label style (FieldLabel). */}
      <span
        id={fid('side-label')}
        className="font-semibold text-muted-foreground text-xs leading-snug"
      >
        Side
      </span>
      <RadioGroup
        id={fid('side')}
        aria-labelledby={fid('side-label')}
        value={value}
        onValueChange={(v) => onChange(v as LineValues['side'])}
        className="flex gap-2"
      >
        {(['debit', 'credit'] as const).map((s) => (
          <label
            key={s}
            htmlFor={fid(`side-${s}`)}
            className={cn(
              sideChoice,
              value === s
                ? 'border-selected-border bg-selected text-selected-foreground'
                : 'bg-card hover:bg-muted',
            )}
          >
            <RadioGroupItem id={fid(`side-${s}`)} value={s} className="sr-only" />
            {s === 'debit' ? 'Debit' : 'Credit'}
          </label>
        ))}
      </RadioGroup>
    </div>
  )
}

/** A foreign bank account's rate at the start: rate, source and date, with the naira it posts. */
export function LineFxFields({
  values,
  set,
  problems,
  currency,
  startOn,
}: {
  values: LineValues
  set: (patch: Partial<LineValues>) => void
  problems: Record<string, string>
  currency: string
  startOn: string | null
}) {
  const fx = values.fx
  const put = (patch: Partial<LineValues['fx']>) => set({ fx: { ...fx, ...patch } })
  const ngn = ngnOf(values.amount, fx.rate)
  return (
    <fieldset className="flex flex-col gap-3 rounded-[10px] border p-3.5">
      <legend className="px-1 font-semibold text-muted-foreground text-xs">
        Exchange rate at the start
      </legend>
      <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-[1fr_8rem_10rem]">
        <LabeledField id={fid('fx.rate')} label={`1 ${currency} =`} error={problems['fx.rate']}>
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
              onChange={(e) => put({ rate: e.target.value.replace(/[^\d.]/g, '') })}
              className="h-11 pl-7 tabular-nums"
            />
          </div>
        </LabeledField>
        <LabeledField id={fid('fx.source')} label="Source" error={problems['fx.source']}>
          <NativeSelect
            {...common('fx.source', problems['fx.source'])}
            value={fx.source}
            onChange={(e) => put({ source: e.target.value as FxRateSource | '' })}
            className="h-11"
          >
            <option value="">Choose</option>
            {FX_RATE_SOURCES.map((s) => (
              <option key={s} value={s}>
                {FX_RATE_SOURCE_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
        </LabeledField>
        <LabeledField id={fid('fx.date')} label="Rate date" error={problems['fx.date']}>
          <Input
            {...common('fx.date', problems['fx.date'])}
            type="date"
            max={startOn ?? undefined}
            value={fx.date}
            onChange={(e) => put({ date: e.target.value })}
            className="h-11 tabular-nums"
          />
        </LabeledField>
      </div>
      <p className="min-h-5 text-muted-foreground text-sm tabular-nums" aria-live="polite">
        {ngn ? `Posts ${moneyText(ngn, 'NGN')} in naira` : 'The naira it posts shows here.'}
      </p>
    </fieldset>
  )
}

export { common as lineFieldProps, fid as lineFieldId }
