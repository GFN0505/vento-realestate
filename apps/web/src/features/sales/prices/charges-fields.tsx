import {
  MAX_CHARGES,
  PRICE_CHARGE_DUE_LABELS,
  PRICE_CHARGE_DUES,
  type PriceChargeDue,
} from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { Button } from '@vento/ui/ui/button'
import { Input } from '@vento/ui/ui/input'
import { PlusIcon, XIcon } from 'lucide-react'
import { MoneyInput } from '@/components/money-input'
import { describedBy, LabeledField } from '../form-parts'
import { blankCharge, type ChargeFields, type ListProblems } from './price-list-values'

type Props = {
  formId: string
  charges: readonly ChargeFields[]
  problems: ListProblems
  onChange: (charges: ChargeFields[]) => void
}

/** Up to 10 charges: a name, ₦ or %, and whether it's due with the deposit or the last instalment. */
export function ChargesFields({ formId, charges, problems, onChange }: Props) {
  const set = (key: string, patch: Partial<ChargeFields>) =>
    onChange(charges.map((c) => (c.key === key ? { ...c, ...patch } : c)))
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-1 font-semibold text-sm">Charges</legend>
      {charges.length === 0 && (
        <p className="text-[13px] text-muted-foreground">
          Fees the buyer pays on top of the price, like a legal fee of 5% with the deposit.
        </p>
      )}
      {charges.map((c, i) => {
        const id = (f: string) => `${formId}-charge-${c.key}-${f}`
        const err = (f: string) => problems[`charge-${c.key}-${f}`]
        return (
          <div key={c.key} className="grid grid-cols-[1fr_auto] gap-3 rounded-[10px] border p-3">
            <LabeledField id={id('name')} label="Charge" error={err('name')}>
              <Input
                id={id('name')}
                value={c.name}
                placeholder="Legal fee"
                maxLength={60}
                autoComplete="off"
                onChange={(e) => set(c.key, { name: e.target.value })}
                {...describedBy(id('name'), err('name'))}
              />
            </LabeledField>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`Remove charge ${i + 1}`}
              onClick={() => onChange(charges.filter((x) => x.key !== c.key))}
              className="mt-6 max-md:size-11"
            >
              <XIcon aria-hidden />
            </Button>
            <div className="col-span-2 grid grid-cols-[auto_1fr] gap-3">
              <LabeledField id={id('basis')} label="As">
                <NativeSelect
                  id={id('basis')}
                  value={c.basis}
                  onChange={(e) => set(c.key, { basis: e.target.value as ChargeFields['basis'] })}
                >
                  <option value="percent">%</option>
                  <option value="fixed">₦</option>
                </NativeSelect>
              </LabeledField>
              {c.basis === 'percent' ? (
                <LabeledField
                  id={id('percent')}
                  label="Percentage of the price"
                  error={err('percent')}
                >
                  <Input
                    id={id('percent')}
                    value={c.percent}
                    inputMode="decimal"
                    placeholder="5"
                    autoComplete="off"
                    className="tabular-nums"
                    onChange={(e) => set(c.key, { percent: e.target.value })}
                    {...describedBy(id('percent'), err('percent'))}
                  />
                </LabeledField>
              ) : (
                <LabeledField id={id('amount')} label="Amount" error={err('amount')}>
                  <MoneyInput
                    id={id('amount')}
                    value={c.amount}
                    onChange={(amount) => set(c.key, { amount })}
                    {...describedBy(id('amount'), err('amount'))}
                  />
                </LabeledField>
              )}
            </div>
            <LabeledField id={id('due')} label="Due" className="col-span-2">
              <NativeSelect
                id={id('due')}
                value={c.due}
                onChange={(e) => set(c.key, { due: e.target.value as PriceChargeDue })}
              >
                {PRICE_CHARGE_DUES.map((d) => (
                  <option key={d} value={d}>
                    {PRICE_CHARGE_DUE_LABELS[d].replace(/^with/, 'With')}
                  </option>
                ))}
              </NativeSelect>
            </LabeledField>
          </div>
        )
      })}
      {charges.length < MAX_CHARGES && (
        <Button
          type="button"
          variant="outline"
          onClick={() => onChange([...charges, blankCharge()])}
          className="self-start max-md:h-11"
        >
          <PlusIcon aria-hidden />
          Add charge
        </Button>
      )}
    </fieldset>
  )
}
