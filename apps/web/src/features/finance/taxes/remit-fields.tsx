import {
  Decimal,
  overBalanceText,
  type RemitStart,
  WHT_NOTE_MAX,
  WHT_REFERENCE_MAX,
} from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { formatDate } from '@vento/ui/lib/format'
import { Input } from '@vento/ui/ui/input'
import { Textarea } from '@vento/ui/ui/textarea'
import { ChevronDownIcon } from 'lucide-react'
import { useState } from 'react'
import { compactNaira } from '@/features/projects/costs/money-words'
import { common, Field } from '../record/field-bits'
import type { RemitProblems, RemitValues } from './remit-values'
import { referenceLabel, TAXES_COPY } from './taxes-words'

const textButton =
  '-ml-1 inline-flex min-h-11 w-fit items-center gap-1 rounded-sm px-1 font-semibold text-[13px] text-muted-foreground outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-8'

type Props = {
  start: RemitStart
  v: RemitValues
  problems: RemitProblems
  change: (patch: Partial<RemitValues>) => void
}

/**
 * Record remittance's fields: the day it was paid (from the period's first open day to today),
 * the company's NGN bank accounts with what the books show (amber, and allowed, when the
 * remittance is more), the tax office's receipt reference and, behind *Add a note*, a note.
 */
export function RemitFields({ start, v, problems, change }: Props) {
  const [more, setMore] = useState(false)
  const account = start.accounts.find((a) => a.id === v.collectionAccountId)
  const over = account?.balance != null && new Decimal(start.amount).gt(account.balance)
  const dayRead = /^\d{4}-\d{2}-\d{2}$/.test(v.paidOn)
  return (
    <>
      <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-[11rem_1fr]">
        <Field
          id="paidOn"
          label={TAXES_COPY.paidOn}
          hint={dayRead ? formatDate(v.paidOn) : undefined}
          error={problems.paidOn}
        >
          <Input
            {...common('paidOn', problems.paidOn, dayRead)}
            type="date"
            min={start.firstDay}
            max={start.today}
            value={v.paidOn}
            onChange={(e) => change({ paidOn: e.target.value })}
            className="h-11 tabular-nums"
          />
        </Field>
        <Field
          id="collectionAccountId"
          label={TAXES_COPY.from}
          error={problems.collectionAccountId}
        >
          <NativeSelect
            {...common('collectionAccountId', problems.collectionAccountId, over)}
            value={v.collectionAccountId}
            onChange={(e) => change({ collectionAccountId: e.target.value })}
            className="h-11 tabular-nums"
          >
            {start.accounts.length !== 1 && <option value="">Choose an account</option>}
            {start.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.balance === null ? a.label : `${a.label} · ${compactNaira(a.balance)}`}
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
      </div>
      <Field
        id="reference"
        label={referenceLabel(start.authorityLabel)}
        hint="As printed on the tax office’s receipt"
        error={problems.reference}
      >
        <Input
          {...common('reference', problems.reference, true)}
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={WHT_REFERENCE_MAX}
          value={v.reference}
          onChange={(e) => change({ reference: e.target.value })}
          className="h-11"
        />
      </Field>
      {more || v.note !== '' ? (
        <Field id="note" label={TAXES_COPY.note} error={problems.note}>
          <Textarea
            {...common('note', problems.note)}
            rows={2}
            maxLength={WHT_NOTE_MAX}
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
          className={textButton}
        >
          <ChevronDownIcon aria-hidden className="size-4" />
          {TAXES_COPY.addNote}
        </button>
      )}
    </>
  )
}
