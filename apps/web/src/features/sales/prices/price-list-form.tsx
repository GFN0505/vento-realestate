import { MAX_UNIT_PRICES, PRICE_LIST_NOTE_MAX, type RoundTo } from '@vento/shared'
import { PlusIcon, TriangleAlertIcon, XIcon } from 'lucide-react'
import { MoneyInput } from '@/components/money-input'
import { NativeSelect } from '@/components/native-select'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { naira } from '@/features/projects/costs/money-words'
import { describedBy, LabeledField } from '../form-parts'
import { ChargesFields } from './charges-fields'
import {
  changeFor,
  fieldKey,
  type ListFields,
  type ListProblems,
  missingLine,
} from './price-list-values'
import { changeShown } from './price-words'

export type TypeRow = { id: string; name: string; unitCount: number; current: string | null }

export type RaiseControls = {
  percent: string
  roundTo: RoundTo | ''
  onPercent: (v: string) => void
  onRoundTo: (v: RoundTo | '') => void
}

type Props = {
  formId: string
  fields: ListFields
  set: (patch: Partial<ListFields>) => void
  problems: ListProblems
  types: readonly TypeRow[]
  units: readonly { id: string; number: string }[]
  today: string
  raise?: RaiseControls
}

/**
 * A draft's fields (board PriceList, schedule dialog): name and date, Schedule next phase's
 * **Raise by** and **Round to**, a price per type with its change, per-unit prices, charges and a
 * note. A type left without a price is warned about in place; sending is still allowed.
 */
export function PriceListForm({
  formId,
  fields,
  set,
  problems,
  types,
  units,
  today,
  raise,
}: Props) {
  const id = (k: string) => `${formId}-${k}`
  const taken = new Set(fields.unitPrices.map((u) => u.unitId))
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <LabeledField id={id('name')} label="Name" error={problems.name} className="col-span-2">
          <Input
            id={id('name')}
            name="name"
            value={fields.name}
            placeholder="Phase 3 prices"
            maxLength={60}
            autoComplete="off"
            onChange={(e) => set({ name: e.target.value })}
            {...describedBy(id('name'), problems.name)}
          />
        </LabeledField>
        <LabeledField
          id={id('effectiveFrom')}
          label="Effective from"
          error={problems.effectiveFrom}
          className="col-span-2"
        >
          <Input
            id={id('effectiveFrom')}
            name="effectiveFrom"
            type="date"
            min={today}
            value={fields.effectiveFrom}
            onChange={(e) => set({ effectiveFrom: e.target.value })}
            {...describedBy(id('effectiveFrom'), problems.effectiveFrom)}
          />
        </LabeledField>
        {raise && (
          <>
            <LabeledField id={id('raise')} label="Raise by (%)">
              <Input
                id={id('raise')}
                value={raise.percent}
                inputMode="decimal"
                autoComplete="off"
                placeholder="8"
                className="tabular-nums"
                onChange={(e) => raise.onPercent(e.target.value)}
              />
            </LabeledField>
            <LabeledField id={id('round')} label="Round to">
              <NativeSelect
                id={id('round')}
                value={raise.roundTo}
                onChange={(e) => raise.onRoundTo(e.target.value as RoundTo | '')}
              >
                <option value="">The kobo</option>
                <option value="100000.00">₦100,000</option>
                <option value="1000000.00">₦1,000,000</option>
              </NativeSelect>
            </LabeledField>
          </>
        )}
      </div>
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 font-semibold text-sm">Price per unit type</legend>
        {types.map((t) => {
          const value = fields.prices[t.id] ?? ''
          const change = changeFor(t.current, value)
          const key = `price-${t.id}`
          return (
            <div key={t.id} className="flex flex-col gap-1.5">
              <LabeledField
                id={id(key)}
                label={`${t.name} · ${t.unitCount} ${t.unitCount === 1 ? 'unit' : 'units'}`}
                error={problems[key]}
                hint={
                  t.current
                    ? `Now ${naira(t.current)}${change ? ` · ${changeShown(change)}` : ''}`
                    : change
                      ? 'New price'
                      : undefined
                }
              >
                <MoneyInput
                  id={id(key)}
                  value={value}
                  onChange={(price) => set({ prices: { ...fields.prices, [t.id]: price } })}
                  {...describedBy(id(key), problems[key], Boolean(t.current || change))}
                />
              </LabeledField>
              {!value.trim() && t.unitCount > 0 && (
                <p className="flex items-start gap-1.5 text-status-amber-fg text-xs">
                  <TriangleAlertIcon aria-hidden className="mt-px size-3.5 shrink-0" />
                  {missingLine(t.name)}
                </p>
              )}
            </div>
          )
        })}
      </fieldset>
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-1 font-semibold text-sm">Unit prices</legend>
        <p className="-mt-1 text-[13px] text-muted-foreground">
          A unit's own price replaces its type's, like a corner plot.
        </p>
        {fields.unitPrices.map((u, i) => {
          const key = `unit-${u.key}`
          const patch = (p: Partial<typeof u>) =>
            set({
              unitPrices: fields.unitPrices.map((x) => (x.key === u.key ? { ...x, ...p } : x)),
            })
          return (
            <div key={u.key} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2">
              <LabeledField id={id(`${key}-unit`)} label="Unit">
                <NativeSelect
                  id={id(`${key}-unit`)}
                  value={u.unitId}
                  onChange={(e) => patch({ unitId: e.target.value })}
                >
                  <option value="" disabled>
                    Choose
                  </option>
                  {units
                    .filter((x) => x.id === u.unitId || !taken.has(x.id))
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.number}
                      </option>
                    ))}
                </NativeSelect>
              </LabeledField>
              <LabeledField id={id(key)} label="Price" error={problems[key]}>
                <MoneyInput
                  id={id(key)}
                  value={u.price}
                  onChange={(price) => patch({ price })}
                  {...describedBy(id(key), problems[key])}
                />
              </LabeledField>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Remove unit price ${i + 1}`}
                onClick={() =>
                  set({ unitPrices: fields.unitPrices.filter((x) => x.key !== u.key) })
                }
                className="mt-6 max-md:size-11"
              >
                <XIcon aria-hidden />
              </Button>
            </div>
          )
        })}
        {fields.unitPrices.length < MAX_UNIT_PRICES && units.length > fields.unitPrices.length && (
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              set({
                unitPrices: [...fields.unitPrices, { key: fieldKey(), unitId: '', price: '' }],
              })
            }
            className="self-start max-md:h-11"
          >
            <PlusIcon aria-hidden />
            Add unit price
          </Button>
        )}
      </fieldset>
      <ChargesFields
        formId={formId}
        charges={fields.charges}
        problems={problems}
        onChange={(charges) => set({ charges })}
      />
      <LabeledField id={id('note')} label="Note" error={problems.note}>
        <Textarea
          id={id('note')}
          name="note"
          rows={2}
          maxLength={PRICE_LIST_NOTE_MAX}
          value={fields.note}
          onChange={(e) => set({ note: e.target.value })}
          {...describedBy(id('note'), problems.note)}
        />
      </LabeledField>
    </>
  )
}
