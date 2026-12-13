import {
  type Currency,
  DISCOUNT_REASON_LABELS,
  dueDateText,
  moneyText,
  type SubscriptionDraft,
} from '@vento/shared'
import { type ReactNode, useId } from 'react'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { rateWords } from '../subscription-words'
import { planChangeLine } from './plan-step'
import type { Problems, Sale, SaleValues, Step } from './sale-values'

type Props = {
  d: SubscriptionDraft
  v: SaleValues
  sale: Sale
  set: (p: Partial<SaleValues>) => void
  problems: Problems
  refusal: string | null
  onEdit: (step: Step) => void
}

function Line({
  label,
  children,
  onEdit,
}: {
  label: string
  children: ReactNode
  onEdit: () => void
}) {
  return (
    <div className="flex items-start justify-between gap-3 py-2.5 text-[13px]">
      <div className="flex min-w-0 flex-col gap-0.5">
        <dt className="text-muted-foreground text-xs">{label}</dt>
        <dd className="font-medium tabular-nums">{children}</dd>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={onEdit}
        aria-label={`Edit ${label.toLowerCase()}`}
        className="shrink-0 max-md:h-11"
      >
        Edit
      </Button>
    </div>
  )
}

/**
 * Review: every line with **Edit**, "Email the letter of offer to a••••@gmail.com" (on), and, above
 * the discount limit or off the usual rate, **Why?** for the approver. Nothing is created until
 * **Create subscription** (or the approval).
 */
export function ReviewStep({ d, v, sale, set, problems, refusal, onEdit }: Props) {
  const id = useId()
  const c = v.currency as Currency
  const l = sale.lines
  const t = sale.schedule?.totals
  const discount = l && l.discountAmount !== '0.00'
  return (
    <div className="flex flex-col gap-4">
      {refusal && (
        <p
          role="alert"
          className="rounded-[10px] border border-destructive/40 px-3 py-2 text-[13px] text-destructive"
        >
          {refusal}
        </p>
      )}
      <dl className="flex flex-col divide-y rounded-[10px] border px-3.5">
        <Line label="Unit" onEdit={() => onEdit('unit')}>
          {d.unit.number} · {d.unit.typeName} · {d.unit.projectName}
        </Line>
        <Line label="Buyer" onEdit={() => onEdit('buyer')}>
          {d.buyer?.name}
        </Line>
        <Line label="Price" onEdit={() => onEdit('price')}>
          <span className="block">List {d.listPrice && moneyText(d.listPrice, 'NGN')}</span>
          {discount && v.discount.reason && (
            <span className="block">
              Discount −{moneyText(l.discountAmount, 'NGN')} ·{' '}
              {DISCOUNT_REASON_LABELS[v.discount.reason]}
            </span>
          )}
          {sale.rate && c !== 'NGN' && (
            <span className="block text-muted-foreground">
              {rateWords(c, { rate: sale.rate, source: v.fx.source || 'manual', date: v.fx.date })}
            </span>
          )}
        </Line>
        <Line label="Plan" onEdit={() => onEdit('plan')}>
          <span className="block">{planChangeLine(sale)}</span>
          {t && (
            <span className="block text-muted-foreground">
              Deposit {moneyText(t.deposit, c)} by {dueDateText(t.depositDueOn)}
              {t.fullPayment
                ? ''
                : ` · ${t.months} months from ${t.firstInstalmentOn ? dueDateText(t.firstInstalmentOn) : ''}`}
            </span>
          )}
        </Line>
        <div className="flex items-baseline justify-between gap-3 py-3 text-[13px]">
          <dt className="font-semibold">Contract price</dt>
          <dd className="text-right font-semibold tabular-nums">
            {sale.contract && moneyText(sale.contract, c)}
            {c !== 'NGN' && l && (
              <span className="block font-normal text-muted-foreground text-xs">
                ≈ {moneyText(l.contractPriceNgn, 'NGN')}
              </span>
            )}
          </dd>
        </div>
      </dl>
      {d.buyer?.emailMasked ? (
        <label
          htmlFor={`${id}-email`}
          className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-[13px]"
        >
          Email the letter of offer to {d.buyer.emailMasked}
          <Switch
            id={`${id}-email`}
            checked={v.emailLetter}
            onCheckedChange={(emailLetter) => set({ emailLetter })}
          />
        </label>
      ) : (
        <p className="text-[13px] text-muted-foreground">
          No email on file. Share the letter once it's created.
        </p>
      )}
      {sale.needsApproval && (
        <Field data-invalid={!!problems.approvalReason}>
          <FieldLabel htmlFor={`${id}-why`}>Why? (for the approver)</FieldLabel>
          <Textarea
            id={`${id}-why`}
            rows={3}
            maxLength={500}
            value={v.approvalReason}
            onChange={(e) => set({ approvalReason: e.target.value })}
            aria-invalid={!!problems.approvalReason}
            aria-describedby={`${id}-why-hint`}
            placeholder="e.g. Repeat buyer, second unit this year"
          />
          <FieldDescription id={`${id}-why-hint`}>
            {sale.fxOff
              ? `The rate is ${sale.fxOff}% off the last one used.`
              : `The discount is above ${d.discountLimitPercent.replace(/\.00$/, '')}%.`}{' '}
            {d.unit.number} stays held for {d.buyer?.name} while it waits.
          </FieldDescription>
          <FieldError>{problems.approvalReason}</FieldError>
        </Field>
      )}
    </div>
  )
}
