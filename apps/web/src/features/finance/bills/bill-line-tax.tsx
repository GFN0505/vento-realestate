import {
  moneyText,
  NO_VAT_REASON_MAX,
  SUPPLY_GOODS_HINT,
  WHT_CATEGORIES,
  WHT_CATEGORY_LABELS,
  type WhtCategory,
} from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { Input } from '@vento/ui/ui/input'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import type { FormLine } from './bill-values'
import { vatRateLabel } from './bills-words'

type Props = {
  at: string
  line: FormLine
  /** The rule's rate when the vendor is VAT registered; null otherwise. */
  vatRate: string | null
  /** Why there's no VAT to pick, when `vatRate` is null: "No VAT: BUA isn't VAT registered." */
  noVatWords: string
  vatAmount: string
  problem: (field: string) => string | undefined
  onLine: (patch: Partial<FormLine>) => void
}

/**
 * A line's VAT and WHT category (rules 7 and 10). VAT is the rule's rate or none, nothing else
 * can be typed; a VAT-registered vendor's line with no VAT says why (the approver reads it). An
 * old-books line never has VAT (it was in the old figure). The WHT category is pre-filled and
 * always changeable; Supply of goods carries its hint.
 */
export function BillLineTax({ at, line, vatRate, noVatWords, vatAmount, problem, onLine }: Props) {
  const reasonError = problem('noVatReason')
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {line.kind === 'old_books' ? (
        <p className="self-end text-muted-foreground text-xs md:pb-3">
          No VAT: it was in the old books' figure.
        </p>
      ) : vatRate === null ? (
        <p className="self-end text-muted-foreground text-xs md:pb-3">{noVatWords}</p>
      ) : (
        <div className="flex flex-col gap-3">
          <LabeledField id={`${at}-vat`} label="VAT" error={problem('vat')}>
            <NativeSelect
              id={`${at}-vat`}
              name="vat"
              value={line.vat}
              onChange={(e) => onLine({ vat: e.target.value === 'none' ? 'none' : 'standard' })}
              {...describedBy(`${at}-vat`, problem('vat'))}
            >
              <option value="standard">
                {vatRateLabel(vatRate)}
                {line.vat === 'standard' ? ` · ${moneyText(vatAmount, 'NGN')}` : ''}
              </option>
              <option value="none">No VAT</option>
            </NativeSelect>
          </LabeledField>
          {line.vat === 'none' && (
            <LabeledField id={`${at}-noVatReason`} label="Why no VAT?" error={reasonError}>
              <Input
                id={`${at}-noVatReason`}
                name="noVatReason"
                autoComplete="off"
                maxLength={NO_VAT_REASON_MAX}
                value={line.noVatReason}
                placeholder="Exempt supply"
                onChange={(e) => onLine({ noVatReason: e.target.value })}
                {...describedBy(`${at}-noVatReason`, reasonError)}
              />
            </LabeledField>
          )}
        </div>
      )}
      <LabeledField
        id={`${at}-whtCategory`}
        label="WHT category"
        hint={line.whtCategory === 'supply_goods' ? SUPPLY_GOODS_HINT : undefined}
        error={problem('whtCategory')}
      >
        <NativeSelect
          id={`${at}-whtCategory`}
          name="whtCategory"
          value={line.whtCategory}
          onChange={(e) => onLine({ whtCategory: e.target.value as WhtCategory })}
          {...describedBy(
            `${at}-whtCategory`,
            problem('whtCategory'),
            line.whtCategory === 'supply_goods',
          )}
        >
          {WHT_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {WHT_CATEGORY_LABELS[c]}
            </option>
          ))}
        </NativeSelect>
      </LabeledField>
    </div>
  )
}
