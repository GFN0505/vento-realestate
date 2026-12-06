import {
  CONTACT_KIND_LABELS,
  CONTACT_KINDS,
  CONTACT_ROLE_LABELS,
  CONTACT_ROLES,
  MAX_VENDOR_TRADES,
  TIN_FOR_PERSON_MESSAGE,
  VENDOR_TRADE_LABELS,
  VENDOR_TRADES,
} from '@vento/shared'
import type { ReactNode } from 'react'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { RadioChips, ToggleChips } from './pick-chips'
import { Text } from './vendor-field-parts'
import type { VendorFields, VendorProblems } from './vendor-values'

type Props = {
  id: string
  fields: VendorFields
  set: (patch: Partial<VendorFields>) => void
  problems: VendorProblems
  /** **Open it** beside a name or RC number another vendor holds. */
  openLink: (field: 'name' | 'rcNumber') => ReactNode
}

const toggle = <T,>(list: readonly T[], value: T) =>
  list.includes(value) ? list.filter((v) => v !== value) : [...list, value]

/** Who they are, what they do, then contact and tax details (sheet pattern, plan §9). */
export function VendorFieldsView({ id, fields: f, set, problems, openLink }: Props) {
  const person = f.kind === 'individual'
  return (
    <>
      <Field data-invalid={!!problems.name}>
        <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
        <Input
          id={`${id}-name`}
          autoComplete="off"
          value={f.name}
          placeholder="e.g. Adaeze Building Supplies"
          aria-invalid={!!problems.name}
          aria-describedby={problems.name ? `${id}-name-error` : undefined}
          onChange={(e) => set({ name: e.target.value })}
        />
        <FieldError id={`${id}-name-error`}>
          {problems.name && (
            <>
              {problems.name} {openLink('name')}
            </>
          )}
        </FieldError>
      </Field>
      <RadioChips
        id={`${id}-kind`}
        legend="Kind"
        options={CONTACT_KINDS.map((k) => ({ value: k, label: CONTACT_KIND_LABELS[k] }))}
        value={f.kind}
        // A TIN typed for a company stays in the form; it's sent blank only when saving a person.
        onChange={(kind) => set({ kind })}
        error={problems.kind}
      />
      <ToggleChips
        id={`${id}-roles`}
        legend="Works as"
        options={CONTACT_ROLES.map((r) => ({ value: r, label: CONTACT_ROLE_LABELS[r] }))}
        values={f.roles}
        onToggle={(r) => set({ roles: toggle(f.roles, r) })}
        error={problems.roles}
      />
      <ToggleChips
        id={`${id}-trades`}
        legend="Trades"
        hint={`Up to ${MAX_VENDOR_TRADES}`}
        options={VENDOR_TRADES.map((t) => ({ value: t, label: VENDOR_TRADE_LABELS[t] }))}
        values={f.trades}
        onToggle={(t) => set({ trades: toggle(f.trades, t) })}
        max={MAX_VENDOR_TRADES}
        error={problems.trades}
      />
      <div className="grid gap-4 sm:grid-cols-2 sm:gap-3.5">
        <Text
          id={id}
          k="phone"
          label="Phone"
          f={f}
          set={set}
          problems={problems}
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          placeholder="0803 123 4567"
        />
        <Text
          id={id}
          k="email"
          label="Email"
          f={f}
          set={set}
          problems={problems}
          type="email"
          inputMode="email"
          autoComplete="email"
          placeholder="e.g. sales@company.ng"
        />
      </div>
      <Field data-invalid={!!problems.address}>
        <FieldLabel htmlFor={`${id}-address`}>Address</FieldLabel>
        <Textarea
          id={`${id}-address`}
          name="street-address"
          autoComplete="street-address"
          rows={2}
          value={f.address}
          placeholder="Optional"
          aria-invalid={!!problems.address}
          onChange={(e) => set({ address: e.target.value })}
        />
        <FieldError>{problems.address}</FieldError>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2 sm:gap-3.5">
        <Text
          id={id}
          k="rcNumber"
          label="RC number"
          f={f}
          set={set}
          problems={problems}
          placeholder="e.g. RC 1234567"
          after={problems.rcNumber && openLink('rcNumber')}
        />
        <Field data-invalid={!!problems.tin}>
          <FieldLabel htmlFor={`${id}-tin`}>TIN</FieldLabel>
          <Input
            id={`${id}-tin`}
            value={person ? '' : f.tin}
            disabled={person}
            autoComplete="off"
            spellCheck={false}
            inputMode="numeric"
            placeholder={person ? 'Not for a person' : 'e.g. 12345678-0001'}
            aria-invalid={!!problems.tin}
            aria-describedby={person ? `${id}-tin-note` : undefined}
            className="tabular-nums"
            onChange={(e) => set({ tin: e.target.value })}
          />
          {person && (
            <FieldDescription id={`${id}-tin-note`}>{TIN_FOR_PERSON_MESSAGE}</FieldDescription>
          )}
          <FieldError>{problems.tin}</FieldError>
        </Field>
      </div>
      <label
        htmlFor={`${id}-vat`}
        className="flex min-h-11 cursor-pointer items-center justify-between gap-4 rounded-lg border px-3.5 py-3"
      >
        <span className="flex flex-col">
          <span className="font-semibold text-sm">VAT registered</span>
          <span className="text-muted-foreground text-xs">VAT is added to their POs.</span>
        </span>
        <Switch
          id={`${id}-vat`}
          checked={f.vatRegistered}
          onCheckedChange={(vatRegistered) => set({ vatRegistered })}
        />
      </label>
      <Text
        id={id}
        k="paymentTerms"
        label="Payment terms"
        f={f}
        set={set}
        problems={problems}
        autoComplete="off"
        placeholder="Optional. 30 days after delivery"
      />
    </>
  )
}
