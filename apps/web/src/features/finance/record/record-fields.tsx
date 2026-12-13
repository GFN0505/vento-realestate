import {
  accountTail,
  FX_RATE_SOURCE_LABELS,
  FX_RATE_SOURCES,
  type FxRateSource,
  moneyText,
  RECEIPT_METHOD_LABELS,
  RECORDABLE_METHODS,
  type ReceiptDraft,
} from '@vento/shared'
import { ChevronDownIcon } from 'lucide-react'
import { type ComponentProps, useState } from 'react'
import { MoneyInput } from '@/components/money-input'
import { NativeSelect } from '@/components/native-select'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import { RadioChips } from '@/features/vendors/pick-chips'
import { cn } from '@/lib/utils'
import type { RecordValues } from './record-values'

export const RECORD_FORM_ID = 'record'
const fid = (key: string) => `${RECORD_FORM_ID}-${key}`

type Props = {
  d: ReceiptDraft
  today: string
  values: RecordValues
  problems: Record<string, string>
  onChange: (patch: Partial<RecordValues>) => void
}

/** Amount, Received on, Method, Into account, Reference, the FX block and More options. */
export function RecordFields({ d, today, values: v, problems, onChange }: Props) {
  const currency = d.currency
  const [more, setMore] = useState(v.note !== '')
  const quick = quickAmounts(d)
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-[1fr_11rem]">
        <Field id="amount" label="Amount" error={problems.amount}>
          <MoneyInput
            {...common('amount', problems.amount)}
            currency={currency}
            value={v.amount}
            placeholder="0.00"
            onChange={(amount) => onChange({ amount })}
            className="h-11 font-semibold text-base"
          />
          {quick.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {quick.map((q) => (
                <button
                  key={q.label}
                  type="button"
                  onClick={() => onChange({ amount: q.amount })}
                  className="inline-flex h-11 items-center rounded-full border px-3 font-medium text-muted-foreground text-xs tabular-nums outline-hidden transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:h-7"
                >
                  {q.label} {moneyText(q.amount, currency)}
                </button>
              ))}
            </div>
          )}
        </Field>
        <Field id="receivedOn" label="Received on" error={problems.receivedOn}>
          <Input
            {...common('receivedOn', problems.receivedOn)}
            type="date"
            min={d.subscription.createdOn}
            max={today}
            value={v.receivedOn}
            onChange={(e) => onChange({ receivedOn: e.target.value })}
            className="h-11 tabular-nums"
          />
        </Field>
      </div>
      {v.fx && <FxFields values={v} d={d} today={today} problems={problems} onChange={onChange} />}
      <div className="flex flex-col gap-1.5">
        <RadioChips
          id={fid('method')}
          legend="Method"
          options={RECORDABLE_METHODS.map((m) => ({ value: m, label: RECEIPT_METHOD_LABELS[m] }))}
          value={v.method}
          onChange={(method) => onChange({ method })}
          error={problems.method}
        />
        {v.method === 'cheque' && (
          <p className="text-muted-foreground text-xs">
            Record cheques once the bank has cleared them.
          </p>
        )}
      </div>
      <Field id="collectionAccountId" label="Into account" error={problems.collectionAccountId}>
        <NativeSelect
          {...common('collectionAccountId', problems.collectionAccountId)}
          value={v.collectionAccountId}
          onChange={(e) => onChange({ collectionAccountId: e.target.value })}
          className="h-11"
        >
          {d.accounts.length !== 1 && <option value="">Choose an account</option>}
          {d.accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.bankName} {accountTail(a.accountNumber)} · {a.currency}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field
        id="bankReference"
        label="Reference"
        hint="Bank narration, teller or POS slip number"
        error={problems.bankReference}
      >
        <Input
          {...common('bankReference', problems.bankReference, true)}
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={80}
          value={v.bankReference}
          placeholder="FT26346XY"
          onChange={(e) => onChange({ bankReference: e.target.value })}
          className="h-11"
        />
      </Field>
      {more ? (
        <Field id="note" label="Note" error={problems.note}>
          <Textarea
            {...common('note', problems.note)}
            rows={2}
            maxLength={300}
            value={v.note}
            onChange={(e) => onChange({ note: e.target.value })}
          />
        </Field>
      ) : (
        <button
          type="button"
          aria-expanded={false}
          onClick={() => setMore(true)}
          className="-ml-1 inline-flex min-h-11 w-fit items-center gap-1 rounded-sm px-1 font-semibold text-[13px] text-muted-foreground outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-8"
        >
          <ChevronDownIcon aria-hidden className="size-4" />
          More options
        </button>
      )}
    </div>
  )
}

/** "Next due ₦2,479,167.00" and "Balance ₦59,500,000.00": one tap fills the usual amounts. */
function quickAmounts(d: ReceiptDraft): { label: string; amount: string }[] {
  const out: { label: string; amount: string }[] = []
  const next = d.money.overdue
    ? { label: 'Overdue', amount: d.money.overdue.amount }
    : d.money.nextDue
      ? { label: 'Next due', amount: d.money.nextDue.amount }
      : null
  if (next) out.push(next)
  if (d.money.balance !== '0.00' && d.money.balance !== next?.amount) {
    out.push({ label: 'Balance', amount: d.money.balance })
  }
  return out
}

function FxFields({ values: v, d, today, problems, onChange }: Props) {
  const fx = v.fx
  if (!fx) return null
  const set = (patch: Partial<NonNullable<RecordValues['fx']>>) =>
    onChange({ fx: { ...fx, ...patch } })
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
              placeholder="1960"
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
      <p className={cn('text-muted-foreground text-xs')}>
        {d.lastRate
          ? 'Pre-filled from the last rate used. The plan stays in its own currency; the naira is for the books.'
          : 'Type the rate with its source and date. The plan stays in its own currency; the naira is for the books.'}
      </p>
    </fieldset>
  )
}

const common = (key: string, error?: string, hint = false) => ({
  id: fid(key),
  name: key,
  autoComplete: 'off',
  ...describedBy(fid(key), error, hint),
})

function Field({ id, ...rest }: Omit<ComponentProps<typeof LabeledField>, 'id'> & { id: string }) {
  return <LabeledField id={fid(id)} {...rest} />
}
