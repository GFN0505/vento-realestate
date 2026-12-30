import { type BillPayStart, Decimal, moneyText, overBalanceText } from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { formatDate } from '@vento/ui/lib/format'
import { Input } from '@vento/ui/ui/input'
import { Textarea } from '@vento/ui/ui/textarea'
import { ChevronDownIcon } from 'lucide-react'
import { useState } from 'react'
import { MoneyInput } from '@/components/money-input'
import { common, Field } from '../record/field-bits'
import type { PayProblems, PayValues } from './pay-values'
import { accountOptionText, PAY_COPY } from './pay-words'

const textButton =
  '-ml-1 inline-flex min-h-11 w-fit items-center gap-1 rounded-sm px-1 font-semibold text-[13px] outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-8'

type Props = {
  start: BillPayStart
  v: PayValues
  problems: PayProblems
  change: (patch: Partial<PayValues>) => void
  /** The amount's problem, set as it's typed or refused. */
  onSettleProblem: (problem: string | null) => void
  onSettleBlur: () => void
  /** What the bank pays, once the server has worked it out for what's typed. */
  bank: string | null
}

/**
 * Record payment's fields: the amount (all that's left to start, **Pay all** to go back to it),
 * the day (bill date or first open day to today), the company’s NGN bank accounts with what the
 * books show in each, the bank's reference and, behind *Add a note*, a note.
 */
export function PayBillFields({
  start,
  v,
  problems,
  change,
  onSettleProblem,
  onSettleBlur,
  bank,
}: Props) {
  const [more, setMore] = useState(false)
  const account = start.accounts.find((a) => a.id === v.collectionAccountId)
  // Allowed, said in amber: the books can be behind the bank (rule 5).
  const over = account?.balance != null && bank !== null && new Decimal(bank).gt(account.balance)
  const dayRead = /^\d{4}-\d{2}-\d{2}$/.test(v.paidOn)
  // "1000" and "1000.00" are the same amount: Pay all only when it differs.
  const all =
    /^\d+(\.\d{1,2})?$/.test(v.settle.trim()) && new Decimal(v.settle.trim()).eq(start.outstanding)
  return (
    <>
      <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-[1fr_11rem]">
        <Field
          id="settle"
          label={PAY_COPY.settleLabel}
          hint={`Left to pay ${moneyText(start.outstanding, 'NGN')}`}
          error={problems.settle}
        >
          <MoneyInput
            {...common('settle', problems.settle, true)}
            value={v.settle}
            placeholder="0.00"
            onChange={(settle) => change({ settle })}
            onRefuse={onSettleProblem}
            onBlur={onSettleBlur}
            className="h-11 font-semibold text-base"
          />
          {!all && (
            <button
              type="button"
              onClick={() => change({ settle: start.outstanding })}
              className={`${textButton} text-link tabular-nums hover:text-link-hover`}
            >
              Pay all {moneyText(start.outstanding, 'NGN')}
            </button>
          )}
        </Field>
        <Field
          id="paidOn"
          label={PAY_COPY.paidOn}
          hint={dayRead ? formatDate(v.paidOn) : undefined}
          error={problems.paidOn}
        >
          <Input
            {...common('paidOn', problems.paidOn, dayRead)}
            type="date"
            min={start.firstOpenDay}
            max={start.today}
            value={v.paidOn}
            onChange={(e) => change({ paidOn: e.target.value })}
            className="h-11 tabular-nums"
          />
        </Field>
      </div>
      <Field id="collectionAccountId" label={PAY_COPY.from} error={problems.collectionAccountId}>
        <NativeSelect
          {...common('collectionAccountId', problems.collectionAccountId, over)}
          value={v.collectionAccountId}
          onChange={(e) => change({ collectionAccountId: e.target.value })}
          className="h-11 tabular-nums"
        >
          {start.accounts.length !== 1 && <option value="">Choose an account</option>}
          {start.accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {accountOptionText(a)}
            </option>
          ))}
        </NativeSelect>
        {over && account?.balance && (
          <p
            id="record-collectionAccountId-hint"
            className="pt-1 font-medium text-status-amber-fg text-xs"
          >
            {overBalanceText(account.balance, account.label)}
          </p>
        )}
      </Field>
      <Field
        id="bankReference"
        label={PAY_COPY.reference}
        hint={PAY_COPY.referenceHint}
        error={problems.bankReference}
      >
        <Input
          {...common('bankReference', problems.bankReference, true)}
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={60}
          value={v.bankReference}
          placeholder="e.g. 0045219877"
          onChange={(e) => change({ bankReference: e.target.value })}
          className="h-11"
        />
      </Field>
      {more || v.note !== '' ? (
        <Field id="note" label={PAY_COPY.note} error={problems.note}>
          <Textarea
            {...common('note', problems.note)}
            rows={2}
            maxLength={300}
            value={v.note}
            onChange={(e) => change({ note: e.target.value })}
          />
        </Field>
      ) : (
        <button
          type="button"
          aria-expanded={false}
          onClick={() => {
            setMore(true)
            requestAnimationFrame(() => document.getElementById('record-note')?.focus())
          }}
          className={`${textButton} text-muted-foreground hover:text-foreground hover:no-underline`}
        >
          <ChevronDownIcon aria-hidden className="size-4" />
          {PAY_COPY.addNote}
        </button>
      )}
    </>
  )
}
