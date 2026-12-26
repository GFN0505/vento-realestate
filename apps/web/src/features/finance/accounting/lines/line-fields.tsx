import { FX_RATE_SOURCE_LABELS, FX_RATE_SOURCES, type FxRateSource, moneyText } from '@vento/shared'
import { Combobox } from '@vento/ui/components/combobox'
import { NativeSelect } from '@vento/ui/components/native-select'
import { cn } from '@vento/ui/lib/utils'
import { Input } from '@vento/ui/ui/input'
import { RadioGroup, RadioGroupItem } from '@vento/ui/ui/radio-group'
import { MoneyInput } from '@/components/money-input'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import { accountGroups, type LineAccount } from './line-accounts'
import { type LineValues, ngnOf } from './line-values'

/*
 * A typed line's fields, shared by opening balances (one line per sheet) and manual journals
 * (many lines in one form): `formId` keeps each line's ids apart ("journal-line-3-amount").
 */

export const LINE_FORM_ID = 'opening-line'
const fid = (key: string, formId = LINE_FORM_ID) => `${formId}-${key}`
const common = (key: string, error?: string, hint = false, formId = LINE_FORM_ID) => ({
  id: fid(key, formId),
  name: key,
  autoComplete: 'off',
  ...describedBy(fid(key, formId), error, hint),
})

const OPENINGS_ACCOUNT_HINT = "Accounts Vento Real Estate posts itself aren't listed."

type Props = {
  values: LineValues
  set: (patch: Partial<LineValues>) => void
  problems: Record<string, string>
  accounts: readonly LineAccount[] | undefined
  account: LineAccount | undefined
  formId?: string
  /** Under Account; opening balances say control accounts aren't listed. */
  accountHint?: string
  /** A saved line's account when the picker doesn't list it (archived since). */
  valueLabel?: string
  /** The picker's words when nothing is listed: the accounts couldn't load, say. */
  emptyText?: string
}

/** Account (by code or name), Debit or Credit, and the amount in the account's own currency. */
export function AccountAmountFields({
  values,
  set,
  problems,
  accounts,
  account,
  formId = LINE_FORM_ID,
  accountHint = OPENINGS_ACCOUNT_HINT,
  valueLabel,
  emptyText,
}: Props) {
  const currency = account?.currency ?? 'NGN'
  const f = (key: string) => fid(key, formId)
  return (
    <>
      <LabeledField
        id={f('accountId')}
        label="Account"
        error={problems.accountId}
        hint={accountHint}
      >
        <Combobox
          id={f('accountId')}
          name="accountId"
          {...describedBy(f('accountId'), problems.accountId, Boolean(accountHint))}
          value={values.accountId}
          onChange={(accountId) => set({ accountId })}
          groups={accountGroups(accounts ?? [])}
          valueLabel={valueLabel}
          loading={!accounts}
          loadingText="Loading accounts…"
          placeholder="Pick an account"
          searchLabel="Search accounts"
          searchPlaceholder="Code or name"
          emptyText={emptyText ?? 'No account matches.'}
        />
      </LabeledField>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[auto_1fr]">
        <SideField value={values.side} onChange={(side) => set({ side })} formId={formId} />
        <LabeledField
          id={f('amount')}
          label={currency === 'NGN' ? 'Amount' : `Amount in ${currency}`}
          error={problems.amount}
        >
          <MoneyInput
            {...common('amount', problems.amount, false, formId)}
            currency={currency}
            value={values.amount}
            onChange={(amount) => set({ amount })}
            className="h-11 md:h-11"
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
  formId,
}: {
  value: LineValues['side']
  onChange: (side: LineValues['side']) => void
  formId: string
}) {
  const f = (key: string) => fid(key, formId)
  return (
    <div className="flex flex-col gap-1.5">
      {/* The other fields' label style (FieldLabel). */}
      <span
        id={f('side-label')}
        className="font-semibold text-muted-foreground text-xs leading-snug"
      >
        Side
      </span>
      <RadioGroup
        id={f('side')}
        aria-labelledby={f('side-label')}
        value={value}
        onValueChange={(v) => onChange(v as LineValues['side'])}
        className="flex gap-2"
      >
        {(['debit', 'credit'] as const).map((s) => (
          <label
            key={s}
            htmlFor={f(`side-${s}`)}
            className={cn(
              sideChoice,
              value === s
                ? 'border-selected-border bg-selected text-selected-foreground'
                : 'bg-card hover:bg-muted',
            )}
          >
            <RadioGroupItem id={f(`side-${s}`)} value={s} className="sr-only" />
            {s === 'debit' ? 'Debit' : 'Credit'}
          </label>
        ))}
      </RadioGroup>
    </div>
  )
}

/**
 * A foreign bank account's rate: rate, source and date (on or before `rateOnOrBefore`: the start,
 * or the journal's date), with the naira it posts.
 */
export function LineFxFields({
  values,
  set,
  problems,
  currency,
  rateOnOrBefore,
  formId = LINE_FORM_ID,
  legend = 'Exchange rate at the start',
}: {
  values: LineValues
  set: (patch: Partial<LineValues>) => void
  problems: Record<string, string>
  currency: string
  rateOnOrBefore: string | null
  formId?: string
  legend?: string
}) {
  const f = (key: string) => fid(key, formId)
  const c = (key: string) => common(key, problems[key], false, formId)
  const fx = values.fx
  const put = (patch: Partial<LineValues['fx']>) => set({ fx: { ...fx, ...patch } })
  const ngn = ngnOf(values.amount, fx.rate)
  return (
    <fieldset className="flex flex-col gap-3 rounded-[10px] border p-3.5">
      <legend className="px-1 font-semibold text-muted-foreground text-xs">{legend}</legend>
      <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-[1fr_8rem_10rem]">
        <LabeledField id={f('fx.rate')} label={`1 ${currency} =`} error={problems['fx.rate']}>
          <div className="relative">
            <span
              aria-hidden
              className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-3 text-muted-foreground text-sm"
            >
              ₦
            </span>
            <Input
              {...c('fx.rate')}
              inputMode="decimal"
              value={fx.rate}
              placeholder="e.g. 1960"
              onChange={(e) => put({ rate: e.target.value.replace(/[^\d.]/g, '') })}
              className="h-11 md:h-11 pl-7 tabular-nums"
            />
          </div>
        </LabeledField>
        <LabeledField id={f('fx.source')} label="Source" error={problems['fx.source']}>
          <NativeSelect
            {...c('fx.source')}
            value={fx.source}
            onChange={(e) => put({ source: e.target.value as FxRateSource | '' })}
            className="h-11 md:h-11"
          >
            <option value="">Choose</option>
            {FX_RATE_SOURCES.map((s) => (
              <option key={s} value={s}>
                {FX_RATE_SOURCE_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
        </LabeledField>
        <LabeledField id={f('fx.date')} label="Rate date" error={problems['fx.date']}>
          <Input
            {...c('fx.date')}
            type="date"
            max={rateOnOrBefore ?? undefined}
            value={fx.date}
            onChange={(e) => put({ date: e.target.value })}
            className="h-11 md:h-11 tabular-nums"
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
