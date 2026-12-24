import {
  DISCOUNT_REASON_LABELS,
  DISCOUNT_REASONS,
  type DiscountReason,
  moneyText,
  planPercentText,
} from '@vento/shared'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { NativeSelect } from '@vento/ui/components/native-select'
import { Button } from '@vento/ui/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Input } from '@vento/ui/ui/input'
import { useId } from 'react'
import { MoneyInput } from '@/components/money-input'
import type { Problems, Sale, SaleValues } from './sale-values'

type Props = {
  value: SaleValues['discount']
  onChange: (next: SaleValues['discount']) => void
  limitPercent: string
  sale: Sale
  problems: Problems
}

/**
 * Discount (spec *New subscription*): % or ₦, one reason ("Choose a reason for the discount") and a note, optional
 * unless the reason is Other,, and
 * "Up to 5% needs no approval." Above it, the line says it goes for approval. Stored in naira.
 */
export function DiscountField({ value: v, onChange, limitPercent, sale, problems }: Props) {
  const id = useId()
  const set = (patch: Partial<SaleValues['discount']>) => onChange({ ...v, ...patch })
  if (!v.on) {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => set({ on: true })}
        className="self-start max-md:h-11"
      >
        Add a discount
      </Button>
    )
  }
  const amount = sale.lines?.discountAmount
  const effect =
    amount && amount !== '0.00'
      ? `${moneyText(amount, 'NGN')} off · ${planPercentText(sale.discountPercent ?? '0')}${sale.needsApproval && !sale.fxOff ? ' · needs approval' : ''}`
      : null
  return (
    <fieldset className="flex flex-col gap-3 rounded-[10px] border p-3.5">
      <legend className="px-1 font-medium text-sm">Discount</legend>
      <div className="flex flex-wrap items-end gap-3">
        <FilterChips
          label="Discount as"
          chips={[
            { value: 'percent', label: '%' },
            { value: 'amount', label: '₦' },
          ]}
          value={v.kind}
          onChange={(kind) => set({ kind, value: '' })}
        />
        <Field data-invalid={!!problems.discountValue} className="w-40">
          <FieldLabel htmlFor={`${id}-value`} className="sr-only">
            {v.kind === 'percent' ? 'Discount in %' : 'Discount in naira'}
          </FieldLabel>
          {v.kind === 'percent' ? (
            <Input
              id={`${id}-value`}
              inputMode="decimal"
              autoComplete="off"
              value={v.value}
              placeholder="5"
              onChange={(e) => set({ value: e.target.value.replace(/[^\d.]/g, '') })}
              aria-invalid={!!problems.discountValue}
              aria-describedby={`${id}-hint`}
              className="tabular-nums"
            />
          ) : (
            <MoneyInput
              id={`${id}-value`}
              value={v.value}
              onChange={(value) => set({ value })}
              aria-invalid={!!problems.discountValue}
              aria-describedby={`${id}-hint`}
            />
          )}
        </Field>
      </div>
      <FieldDescription id={`${id}-hint`} aria-live="polite">
        {effect ?? `Up to ${planPercentText(limitPercent)} needs no approval.`}
      </FieldDescription>
      <FieldError>{problems.discountValue}</FieldError>
      <Field data-invalid={!!problems.discountReason}>
        <FieldLabel htmlFor={`${id}-reason`}>Choose a reason for the discount</FieldLabel>
        <NativeSelect
          id={`${id}-reason`}
          value={v.reason}
          onChange={(e) => set({ reason: e.target.value as DiscountReason | '' })}
          name="discount-reason"
          aria-invalid={!!problems.discountReason}
        >
          <option value="">Choose a reason</option>
          {DISCOUNT_REASONS.map((r) => (
            <option key={r} value={r}>
              {DISCOUNT_REASON_LABELS[r]}
            </option>
          ))}
        </NativeSelect>
        <FieldError>{problems.discountReason}</FieldError>
      </Field>
      <Field data-invalid={!!problems.discountNote}>
        <FieldLabel htmlFor={`${id}-note`}>
          {v.reason === 'other' ? 'Note' : 'Note (optional)'}
        </FieldLabel>
        <Input
          id={`${id}-note`}
          name="discount-note"
          autoComplete="off"
          maxLength={300}
          value={v.note}
          onChange={(e) => set({ note: e.target.value })}
          aria-invalid={!!problems.discountNote}
        />
        <FieldError>{problems.discountNote}</FieldError>
      </Field>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => onChange({ on: false, kind: 'percent', value: '', reason: '', note: '' })}
        className="self-start max-md:h-11"
      >
        Remove discount
      </Button>
    </fieldset>
  )
}
