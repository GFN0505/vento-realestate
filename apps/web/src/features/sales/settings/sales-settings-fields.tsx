import { FINISH_STATE_LABELS, FINISH_STATES, type FinishState } from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { cn } from '@vento/ui/lib/utils'
import { Input } from '@vento/ui/ui/input'
import { type ReactNode, useId } from 'react'
import { describedBy, LabeledField } from '../form-parts'
import type { SettingsKey } from './sales-settings-values'

export const SETTINGS_FORM_ID = 'sales-settings'
const FORM = SETTINGS_FORM_ID

type FieldSpec = { label: string; hint: string; suffix: string; decimal?: boolean }

const FIELDS: Record<SettingsKey, FieldSpec> = {
  discountLimitPercent: {
    label: 'Discount limit',
    hint: 'Discounts up to this need no approval.',
    suffix: '%',
    decimal: true,
  },
  fxTolerancePercent: {
    label: 'FX rate tolerance',
    hint: 'A foreign sale whose rate is further than this from the last rate used for that currency needs approval.',
    suffix: '%',
    decimal: true,
  },
  holdHours: {
    label: 'Reservation hold',
    hint: 'How long a reservation keeps a unit for a buyer.',
    suffix: 'hours',
  },
  holdLimit: {
    label: 'Holds per agent',
    hint: 'Units one person can have on hold at once, including those waiting for a discount.',
    suffix: 'units',
  },
  offerDays: {
    label: 'Offer stands for',
    hint: 'The deposit is due by the end of it. After that an unpaid offer lapses.',
    suffix: 'days',
  },
  allocationThresholdPercent: {
    label: 'Allocation threshold',
    hint: "Allocation letters can be issued once a buyer has paid this much of the total and their KYC is verified. New allocations use it. Letters already issued don't change.",
    suffix: '%',
  },
}

export const GROUPS: { title: string; keys: SettingsKey[] }[] = [
  { title: 'What needs approval', keys: ['discountLimitPercent', 'fxTolerancePercent'] },
  { title: 'Holds and offers', keys: ['holdHours', 'holdLimit', 'offerDays'] },
  { title: 'Allocation', keys: ['allocationThresholdPercent'] },
]

/** "3 days", "2 days 4 h": what a number of hours means, shown inside the field (no shift). */
export function hoursInDays(value: string): string | null {
  if (!/^\s*\d{1,4}\s*$/.test(value)) return null
  const hours = Number(value)
  if (hours < 24) return null
  const days = Math.floor(hours / 24)
  const rest = hours % 24
  return `${days} ${days === 1 ? 'day' : 'days'}${rest ? ` ${rest} h` : ''}`
}

export function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-4 rounded-[10px] border bg-card p-4 sm:p-6"
    >
      <h2 id={id} className="font-heading font-semibold text-[15px]">
        {title}
      </h2>
      <div className="grid gap-4 md:grid-cols-2">{children}</div>
    </section>
  )
}

type FieldProps = {
  k: SettingsKey
  value: string
  error?: string
  readOnly: boolean
  onChange: (value: string) => void
}

export function NumberField({ k, value, error, readOnly, onChange }: FieldProps) {
  const spec = FIELDS[k]
  const id = `${FORM}-${k}`
  const days = k === 'holdHours' ? hoursInDays(value) : null
  return (
    <LabeledField id={id} label={spec.label} hint={spec.hint} error={error} className="max-w-sm">
      <div className="relative">
        <Input
          id={id}
          name={k}
          inputMode={spec.decimal ? 'decimal' : 'numeric'}
          autoComplete="off"
          value={value}
          // Read-only, not disabled: the value stays readable at full contrast and can be copied.
          readOnly={readOnly}
          onChange={(e) => onChange(e.target.value)}
          // Plain, not the shaded read-only field: the suffix keeps its contrast on it.
          className={cn(
            'read-only:bg-transparent tabular-nums',
            k === 'holdHours' ? 'pr-32' : 'pr-16',
          )}
          {...describedBy(id, error, true)}
        />
        <span
          aria-hidden
          className="-translate-y-1/2 pointer-events-none absolute top-1/2 right-3 text-muted-foreground text-sm"
        >
          {spec.suffix}
          {k === 'holdHours' && days && ` · ${days}`}
        </span>
      </div>
    </LabeledField>
  )
}

type FinishProps = {
  value: FinishState | ''
  readOnly: boolean
  onChange: (value: FinishState | '') => void
}

/** The finish a new unit type starts with; a type can still say its own. */
export function FinishField({ value, readOnly, onChange }: FinishProps) {
  const id = `${FORM}-defaultFinishState`
  return (
    <LabeledField
      id={id}
      label="Default finish"
      hint="New unit types start with this. The price sheet prints it under the price."
      className="max-w-sm"
    >
      <NativeSelect
        id={id}
        name="defaultFinishState"
        value={value}
        disabled={readOnly}
        // Shown as a value to read, not a faded control.
        className="disabled:cursor-default disabled:text-foreground disabled:opacity-100"
        onChange={(e) => onChange(e.target.value as FinishState | '')}
        {...describedBy(id, undefined, true)}
      >
        <option value="">Not stated</option>
        {FINISH_STATES.map((f) => (
          <option key={f} value={f}>
            {FINISH_STATE_LABELS[f]}
          </option>
        ))}
      </NativeSelect>
    </LabeledField>
  )
}
