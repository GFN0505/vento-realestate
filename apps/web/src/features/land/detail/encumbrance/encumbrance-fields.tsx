import { NativeSelect } from '@vento/ui/components/native-select'
import { todayInLagos } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
import { Field, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Input } from '@vento/ui/ui/input'
import { Textarea } from '@vento/ui/ui/textarea'
import { ChevronDownIcon } from 'lucide-react'
import { type ReactNode, useId, useState } from 'react'
import { type UseFormReturn, useWatch } from 'react-hook-form'
import { ENCUMBRANCE_TYPE_OPTIONS } from '../../encumbrance-words'
import {
  type EncumbranceContext,
  type EncumbranceFormValues,
  nextOnLabel,
} from './encumbrance-values'

type Props = {
  form: UseFormReturn<EncumbranceFormValues, EncumbranceContext>
  /** Add only: Type can't change once recorded. */
  showType: boolean
  /** The evidence field (Add) or its read-only line (Edit), placed after Reference. */
  evidence: ReactNode
}

const optional = <span className="font-normal text-muted-foreground"> (optional)</span>

/**
 * Type, Claimant or holder, Date served or lodged, Reference, the evidence, Lawyer and Next date
 * (*Hearing* for a court order); Notes behind More options (spec copy, boards EncumbranceAdd and
 * EncumbranceMobile). One column on phones, pairs from `sm`.
 */
export function EncumbranceFields({ form, showType, evidence }: Props) {
  const id = useId()
  const { errors } = form.formState
  const type = useWatch({ control: form.control, name: 'type' })
  const today = todayInLagos()
  const described = (field: keyof EncumbranceFormValues) =>
    errors[field] ? `${id}-${field}-error` : undefined
  const error = (field: keyof EncumbranceFormValues) => (
    <FieldError id={`${id}-${field}-error`}>{errors[field]?.message}</FieldError>
  )

  return (
    <>
      {showType && (
        <Field data-invalid={!!errors.type}>
          <FieldLabel htmlFor={`${id}-type`}>Type</FieldLabel>
          <NativeSelect
            id={`${id}-type`}
            aria-invalid={!!errors.type}
            aria-describedby={described('type')}
            {...form.register('type')}
          >
            <option value="" disabled>
              Choose a type
            </option>
            {ENCUMBRANCE_TYPE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </NativeSelect>
          {error('type')}
        </Field>
      )}
      <Field data-invalid={!!errors.claimant}>
        <FieldLabel htmlFor={`${id}-claimant`}>Claimant or holder</FieldLabel>
        <Input
          id={`${id}-claimant`}
          autoComplete="off"
          autoCapitalize="words"
          placeholder={type === 'mortgage' ? 'Sterling Bank' : 'Ogunbiyi family'}
          aria-invalid={!!errors.claimant}
          aria-describedby={described('claimant')}
          {...form.register('claimant')}
        />
        {error('claimant')}
      </Field>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field data-invalid={!!errors.servedOn}>
          <FieldLabel htmlFor={`${id}-servedOn`}>Date served or lodged</FieldLabel>
          <Input
            id={`${id}-servedOn`}
            type="date"
            max={today}
            className="tabular-nums"
            aria-invalid={!!errors.servedOn}
            aria-describedby={described('servedOn')}
            {...form.register('servedOn')}
          />
          {error('servedOn')}
        </Field>
        <Field data-invalid={!!errors.reference}>
          <FieldLabel htmlFor={`${id}-reference`}>Reference{optional}</FieldLabel>
          <Input
            id={`${id}-reference`}
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="characters"
            placeholder="e.g. FHC/L/CS/1182/2026"
            className="tabular-nums"
            aria-invalid={!!errors.reference}
            aria-describedby={described('reference')}
            {...form.register('reference')}
          />
          {error('reference')}
        </Field>
      </div>
      {evidence}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field data-invalid={!!errors.lawyer}>
          <FieldLabel htmlFor={`${id}-lawyer`}>Lawyer{optional}</FieldLabel>
          <Input
            id={`${id}-lawyer`}
            autoComplete="organization"
            autoCapitalize="words"
            placeholder="Adebanjo & Co."
            aria-invalid={!!errors.lawyer}
            aria-describedby={described('lawyer')}
            {...form.register('lawyer')}
          />
          {error('lawyer')}
        </Field>
        <Field data-invalid={!!errors.nextOn}>
          <FieldLabel htmlFor={`${id}-nextOn`}>
            {nextOnLabel(type)}
            {optional}
          </FieldLabel>
          <Input
            id={`${id}-nextOn`}
            type="date"
            className="tabular-nums"
            aria-invalid={!!errors.nextOn}
            aria-describedby={described('nextOn')}
            {...form.register('nextOn')}
          />
          {error('nextOn')}
        </Field>
      </div>
      <NotesDisclosure form={form} id={id} />
    </>
  )
}

/** Notes, behind More options (open when editing one that has notes, or on an error). */
function NotesDisclosure({ form, id }: Pick<Props, 'form'> & { id: string }) {
  const { errors, defaultValues } = form.formState
  const [open, setOpen] = useState(Boolean(defaultValues?.notes))
  const shown = open || Boolean(errors.notes)
  return (
    <div className="flex flex-col gap-4">
      <button
        type="button"
        aria-expanded={shown}
        aria-controls={`${id}-more`}
        onClick={() => setOpen(!shown)}
        className="-mx-1 flex min-h-11 items-center gap-1.5 self-start rounded-md px-1 font-semibold text-[13px] text-link outline-hidden hover:text-link-hover focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-8"
      >
        More options
        <ChevronDownIcon
          aria-hidden
          className={cn(
            'size-4 transition-transform duration-150 motion-reduce:transition-none',
            shown && 'rotate-180',
          )}
        />
      </button>
      <div id={`${id}-more`} hidden={!shown}>
        <Field data-invalid={!!errors.notes}>
          <FieldLabel htmlFor={`${id}-notes`}>Notes</FieldLabel>
          <Textarea
            id={`${id}-notes`}
            rows={3}
            placeholder="e.g. Claim covers 1.1 ha on the north side"
            aria-invalid={!!errors.notes}
            {...form.register('notes')}
          />
          <FieldError>{errors.notes?.message}</FieldError>
        </Field>
      </div>
    </div>
  )
}
