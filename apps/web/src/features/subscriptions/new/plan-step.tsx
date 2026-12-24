import {
  type Currency,
  moneyText,
  planPercentText,
  priceChangeWords,
  type SubscriptionDraft,
} from '@vento/shared'
import { FilterChips } from '@vento/ui/components/filter-chips'
import { Field, FieldDescription, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Input } from '@vento/ui/ui/input'
import { useId } from 'react'
import { MoneyInput } from '@/components/money-input'
import { ScheduleTable } from '@/features/payments/schedule-table'
import { PlanCards } from './plan-cards'
import { type Problems, type Sale, type SaleValues, withPlan } from './sale-values'

type Props = {
  d: SubscriptionDraft
  v: SaleValues
  sale: Sale
  set: (p: Partial<SaleValues>) => void
  problems: Problems
  refusal: string | null
}

/** "24 months · +12% · ₦9,520,000.00": the plan's change on the price after discount. */
export function planChangeLine(sale: Sale): string | null {
  const t = sale.template
  const l = sale.lines
  if (!t || !l) return null
  const change = priceChangeWords(t.priceChangePercent)
  if (!change) return `${t.name} · no price change`
  return `${t.name} · ${change} · ${moneyText(l.planChangeAmount, 'NGN')}`
}

/**
 * Plan: the project's offered templates (the default first picked), Deposit % ⇄ amount, Months,
 * First instalment, and the schedule as it will be, with **Show all 26 rows**.
 */
export function PlanStep({ d, v, sale, set, problems, refusal }: Props) {
  const id = useId()
  const currency = v.currency as Currency
  const t = sale.template
  return (
    <div className="flex flex-col gap-5">
      {refusal && (
        <p
          role="alert"
          className="rounded-[10px] border border-destructive/40 px-3 py-2 text-[13px] text-destructive"
        >
          {refusal}
        </p>
      )}
      <PlanCards
        plans={d.plans}
        picked={v.planId}
        onPick={(p) => set(withPlan(v, p))}
        error={problems.plan}
      />
      {t && (
        <>
          <p className="text-[13px] text-muted-foreground">{planChangeLine(sale)}</p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field data-invalid={!!problems.deposit}>
              <div className="flex items-center justify-between gap-2">
                <FieldLabel htmlFor={`${id}-deposit`}>Deposit</FieldLabel>
                <FilterChips
                  label="Deposit as"
                  chips={[
                    { value: 'percent', label: '%' },
                    { value: 'amount', label: 'Amount' },
                  ]}
                  value={v.deposit.by}
                  onChange={(by) =>
                    set({
                      deposit: {
                        by,
                        value:
                          by === 'amount'
                            ? (sale.schedule?.totals?.deposit ?? '')
                            : planPercentText(
                                sale.schedule?.totals?.depositPercent ?? t.depositMinPercent,
                              ).replace('%', ''),
                      },
                    })
                  }
                />
              </div>
              {v.deposit.by === 'percent' ? (
                <Input
                  id={`${id}-deposit`}
                  inputMode="decimal"
                  autoComplete="off"
                  value={v.deposit.value}
                  onChange={(e) =>
                    set({
                      deposit: { by: 'percent', value: e.target.value.replace(/[^\d.]/g, '') },
                    })
                  }
                  aria-invalid={!!problems.deposit}
                  aria-describedby={`${id}-deposit-hint`}
                  className="tabular-nums"
                />
              ) : (
                <MoneyInput
                  id={`${id}-deposit`}
                  currency={currency}
                  value={v.deposit.value}
                  onChange={(value) => set({ deposit: { by: 'amount', value } })}
                  aria-invalid={!!problems.deposit}
                  aria-describedby={`${id}-deposit-hint`}
                />
              )}
              <FieldDescription id={`${id}-deposit-hint`}>
                {sale.schedule?.totals
                  ? v.deposit.by === 'percent'
                    ? moneyText(sale.schedule.totals.deposit, currency)
                    : `${planPercentText(sale.schedule.totals.depositPercent)} of the price`
                  : `At least ${planPercentText(t.depositMinPercent)}`}
              </FieldDescription>
              <FieldError>{problems.deposit}</FieldError>
            </Field>
            <Field data-invalid={!!problems.months}>
              <FieldLabel htmlFor={`${id}-months`}>Months</FieldLabel>
              <Input
                id={`${id}-months`}
                inputMode="numeric"
                autoComplete="off"
                value={v.months}
                disabled={t.maxMonths === 0}
                onChange={(e) => set({ months: e.target.value.replace(/\D/g, '').slice(0, 3) })}
                aria-invalid={!!problems.months}
                className="tabular-nums"
              />
              <FieldDescription>
                {t.maxMonths === 0 ? 'Paid in full with the deposit' : `Up to ${t.maxMonths}`}
              </FieldDescription>
              <FieldError>{problems.months}</FieldError>
            </Field>
            {t.maxMonths > 0 && (
              <Field data-invalid={!!problems.firstInstalmentOn}>
                <FieldLabel htmlFor={`${id}-first`}>First instalment</FieldLabel>
                <Input
                  id={`${id}-first`}
                  type="date"
                  min={d.offerValidUntil}
                  value={v.firstInstalmentOn}
                  onChange={(e) => set({ firstInstalmentOn: e.target.value })}
                  aria-invalid={!!problems.firstInstalmentOn}
                  className="tabular-nums"
                />
                <FieldDescription>Leave empty for a month after the deposit date.</FieldDescription>
                <FieldError>{problems.firstInstalmentOn}</FieldError>
              </Field>
            )}
          </div>
          {sale.schedule && sale.schedule.rows.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="font-medium text-sm">
                Schedule · {sale.schedule.rows.length} payments
              </h3>
              <ScheduleTable
                caption="Schedule preview"
                rows={sale.schedule.rows.map((r) => ({
                  key: String(r.position),
                  label: r.label,
                  dueOn: r.dueOn,
                  amount: r.amount,
                  currency: r.currency,
                  amountNgn: r.currency === 'NGN' ? null : r.amountNgn,
                }))}
              />
            </div>
          )}
        </>
      )}
    </div>
  )
}
