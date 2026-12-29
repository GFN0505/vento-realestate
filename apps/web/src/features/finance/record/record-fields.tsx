import {
  accountTail,
  moneyText,
  RECEIPT_METHOD_LABELS,
  RECORDABLE_METHODS,
  type ReceiptDraft,
} from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { Input } from '@vento/ui/ui/input'
import { Textarea } from '@vento/ui/ui/textarea'
import { ChevronDownIcon } from 'lucide-react'
import { useState } from 'react'
import { MoneyInput } from '@/components/money-input'
import { RadioChips } from '@/features/vendors/pick-chips'
import { common, Field, fid, RECORD_FORM_ID } from './field-bits'
import { FxFields } from './fx-fields'
import { amountNgnOf, type RecordValues } from './record-values'
import type { OfferedFx } from './use-offered-fx'

export { RECORD_FORM_ID }

type Props = {
  d: ReceiptDraft
  today: string
  values: RecordValues
  problems: Record<string, string>
  onChange: (patch: Partial<RecordValues>) => void
  /** The amount box refused an edit (two points, a comma after the point…), or took one. */
  onRefuse: (problem: string | null) => void
  /** The rate offered for the received-on day (Finance slice 7). */
  offered: OfferedFx
}

/** Amount, Received on, Method, Into account, Reference, the FX block and More options. */
export function RecordFields({
  d,
  today,
  values: v,
  problems,
  onChange,
  onRefuse,
  offered,
}: Props) {
  const currency = d.currency
  const [more, setMore] = useState(v.note !== '')
  const ngn = currency === 'NGN' ? null : amountNgnOf(d, v)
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
            onRefuse={onRefuse}
            className="h-11 font-semibold text-base"
          />
          {ngn && (
            <p className="pt-1 text-muted-foreground text-xs tabular-nums">
              ≈ {moneyText(ngn, 'NGN')}
            </p>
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
      {v.fx && (
        <FxFields
          d={d}
          today={today}
          fx={v.fx}
          problems={problems}
          onChange={(fx) => onChange({ fx })}
          offered={offered}
        />
      )}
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
          placeholder="e.g. FT26346XY"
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
