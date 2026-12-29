import {
  NIGERIAN_STATES,
  type NigerianState,
  NO_TAX_ID_WHT_TEXT,
  stateLabel,
  TAX_ID_DIGITS,
  TAX_ID_FORM_LABELS,
  VENDOR_TAX_ID_FORMS,
  type VendorTaxDetails,
} from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { Button } from '@vento/ui/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Input } from '@vento/ui/ui/input'
import { Switch } from '@vento/ui/ui/switch'
import type { ReactNode } from 'react'
import { RadioChips } from './pick-chips'
import { taxIdWords } from './vendor-tax-card'
import type { TaxFields, TaxProblems } from './vendor-tax-values'

type Props = {
  id: string
  details: VendorTaxDetails
  fields: TaxFields
  set: (patch: Partial<TaxFields>) => void
  problems: TaxProblems
}

function Toggle(p: {
  id: string
  title: string
  note: ReactNode
  checked: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <label
      htmlFor={p.id}
      className="flex min-h-11 cursor-pointer items-center justify-between gap-4 rounded-lg border px-3.5 py-3"
    >
      <span className="flex flex-col">
        <span className="font-semibold text-sm">{p.title}</span>
        <span className="text-muted-foreground text-xs">{p.note}</span>
      </span>
      <Switch id={p.id} checked={p.checked} onCheckedChange={p.onChange} />
    </label>
  )
}

/** Where they live, the small-business exemption, then the tax ID (a person's, never shown). */
export function VendorTaxFields({ id, details: v, fields: f, set, problems }: Props) {
  const person = v.kind === 'individual'
  const held = taxIdWords(v)
  return (
    <>
      <Toggle
        id={`${id}-resident`}
        title={person ? 'Resident in Nigeria' : 'Based in Nigeria'}
        note="WHT rules differ for vendors outside Nigeria."
        checked={f.resident}
        onChange={(resident) => set({ resident })}
      />
      {f.resident && (
        <Field data-invalid={problems.state ? true : undefined}>
          <FieldLabel htmlFor={`${id}-state`}>State{person ? '' : ' (optional)'}</FieldLabel>
          <NativeSelect
            id={`${id}-state`}
            value={f.state}
            onChange={(e) => set({ state: e.target.value as NigerianState | '' })}
            aria-invalid={problems.state ? true : undefined}
            aria-describedby={`${id}-state-hint`}
          >
            <option value="">Choose a state</option>
            {NIGERIAN_STATES.map((s) => (
              <option key={s} value={s}>
                {stateLabel(s)}
              </option>
            ))}
          </NativeSelect>
          <FieldDescription id={`${id}-state-hint`}>
            {person
              ? "A person's WHT goes to the state they live in."
              : 'Where the company is based.'}
          </FieldDescription>
          <FieldError>{problems.state}</FieldError>
        </Field>
      )}
      <Toggle
        id={`${id}-small`}
        title="Small business"
        note={
          // The rule text is the declared small supplier's dated rule (decision 0083), a sentence.
          v.smallBusinessRule
            ? `${v.smallBusinessRule}.`
            : 'They declared themselves a small company. Your accountant decides when it applies.'
        }
        checked={f.smallBusiness}
        onChange={(smallBusiness) => set({ smallBusiness })}
      />
      {person ? (
        <PersonTaxId
          id={id}
          held={held}
          f={f}
          set={set}
          problems={problems}
          hasOne={v.taxId !== null}
        />
      ) : (
        <div className="flex flex-col gap-1 rounded-lg border px-3.5 py-3 text-sm">
          <span
            className={
              held.missing ? 'font-semibold text-status-amber-fg' : 'font-semibold tabular-nums'
            }
          >
            {held.text}
          </span>
          <span className="text-muted-foreground text-xs">
            {held.missing && `${NO_TAX_ID_WHT_TEXT} `}A company's TIN is on its contact details.
            Anyone who can edit vendors changes it in Edit vendor.
          </span>
        </div>
      )}
    </>
  )
}

type PersonProps = {
  id: string
  held: { text: string; missing: boolean }
  hasOne: boolean
  f: TaxFields
  set: (patch: Partial<TaxFields>) => void
  problems: TaxProblems
}

/** Keep, replace or remove the one on file, or add one: NIN (11 digits) or Tax ID (13). */
function PersonTaxId({ id, held, hasOne, f, set, problems }: PersonProps) {
  const digits = TAX_ID_DIGITS[f.form]
  // Each choice swaps the buttons, so focus goes where the next step is (the number, Keep it, or
  // back to Replace / Add) instead of falling to the sheet.
  const move = (patch: Partial<TaxFields>, to: string) => {
    set(patch)
    requestAnimationFrame(() => document.getElementById(to)?.focus())
  }
  return (
    <div className="flex flex-col gap-3 rounded-lg border px-3.5 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          className={
            f.taxId === 'remove'
              ? 'text-sm line-through text-muted-foreground'
              : held.missing
                ? 'font-semibold text-sm text-status-amber-fg'
                : 'font-semibold text-sm tabular-nums'
          }
        >
          {held.text}
        </span>
        {f.taxId === 'keep' ? (
          <span className="flex gap-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              id={`${id}-change`}
              onClick={() => move({ taxId: 'set' }, `${id}-number`)}
              className="max-md:h-11"
            >
              {hasOne ? 'Replace' : 'Add'}
            </Button>
            {hasOne && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => move({ taxId: 'remove' }, `${id}-undo`)}
                className="max-md:h-11"
              >
                Remove
              </Button>
            )}
          </span>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            id={`${id}-undo`}
            onClick={() => move({ taxId: 'keep', number: '' }, `${id}-change`)}
            className="max-md:h-11"
          >
            {f.taxId === 'remove' ? 'Keep it' : hasOne ? 'Keep current' : 'Not now'}
          </Button>
        )}
      </div>
      {held.missing && f.taxId === 'keep' && (
        <p className="text-muted-foreground text-xs">{NO_TAX_ID_WHT_TEXT}</p>
      )}
      {f.taxId === 'remove' && (
        <p className="text-muted-foreground text-xs">Removed when you save. {NO_TAX_ID_WHT_TEXT}</p>
      )}
      {f.taxId === 'set' && (
        <>
          <RadioChips
            id={`${id}-form`}
            legend="Which number"
            options={VENDOR_TAX_ID_FORMS.map((k) => ({ value: k, label: TAX_ID_FORM_LABELS[k] }))}
            value={f.form}
            onChange={(form) => set({ form })}
          />
          <Field data-invalid={problems.number ? true : undefined}>
            <FieldLabel htmlFor={`${id}-number`}>{TAX_ID_FORM_LABELS[f.form]}</FieldLabel>
            <Input
              id={`${id}-number`}
              name="vendor-tax-number"
              inputMode="numeric"
              autoComplete="off"
              spellCheck={false}
              data-1p-ignore
              maxLength={40}
              value={f.number}
              onChange={(e) => set({ number: e.target.value })}
              aria-invalid={problems.number ? true : undefined}
              aria-describedby={`${id}-number-hint`}
              className="tabular-nums"
            />
            <FieldDescription id={`${id}-number-hint`}>
              {digits} digits. Kept sealed: after saving only the last 4 show.
            </FieldDescription>
            <FieldError>{problems.number}</FieldError>
          </Field>
        </>
      )}
    </div>
  )
}
