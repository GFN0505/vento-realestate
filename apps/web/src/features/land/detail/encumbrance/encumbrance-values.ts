import {
  alwaysBlocks,
  type Encumbrance,
  type EncumbranceType,
  nextDateLabel,
  nextOnProblem,
  type RecordEncumbranceInput,
  recordEncumbranceInput,
  type UpdateEncumbranceInput,
  updateEncumbranceInput,
} from '@vento/shared'
import { todayInLagos } from '@vento/ui/lib/format'
import type { FieldErrors, Resolver } from 'react-hook-form'

/*
 * What Add and Edit encumbrance hold while typing: strings ('' = none), so nothing typed is lost.
 * The shared schemas check the request each becomes; the sheet adds what needs today (no future
 * dates, the next date's bounds). Evidence is a file field outside the form.
 */

export type EncumbranceFormValues = {
  /** No default: the person says what it is. Fixed after recording. */
  type: EncumbranceType | ''
  claimant: string
  servedOn: string
  reference: string
  lawyer: string
  nextOn: string
  notes: string
  /** The mortgage switch; every other type blocks whatever this says. */
  blocksSales: boolean
}

export type EncumbranceMode = 'add' | 'edit'

/** Locked on except for a mortgage, which blocks only when switched on (spec question 2). */
export function blocksSales(values: Pick<EncumbranceFormValues, 'type' | 'blocksSales'>): boolean {
  return values.type === '' || alwaysBlocks(values.type) || values.blocksSales
}

/** Served today; the lawyer last used (this device, then this parcel). */
export function addDefaults(lawyer: string | null): EncumbranceFormValues {
  return {
    type: '',
    claimant: '',
    servedOn: todayInLagos(),
    reference: '',
    lawyer: lawyer ?? '',
    nextOn: '',
    notes: '',
    blocksSales: false,
  }
}

export function editDefaults(enc: Encumbrance): EncumbranceFormValues {
  return {
    type: enc.type,
    claimant: enc.claimant ?? '',
    servedOn: enc.servedOn,
    reference: enc.reference ?? '',
    lawyer: enc.lawyer ?? '',
    nextOn: enc.nextOn ?? '',
    notes: enc.notes ?? '',
    blocksSales: enc.blocksSales,
  }
}

/** The Record request for these values and a finished evidence upload. */
export function recordInput(
  parcelId: string,
  fileId: string,
  values: EncumbranceFormValues,
): RecordEncumbranceInput {
  const type = values.type || 'court_order'
  return {
    parcelId,
    type,
    blocksSales: blocksSales({ type, blocksSales: values.blocksSales }),
    claimant: values.claimant,
    servedOn: values.servedOn,
    reference: values.reference,
    lawyer: values.lawyer,
    nextOn: values.nextOn || null,
    notes: values.notes,
    evidence: { fileId },
  }
}

const DETAIL_FIELDS = ['claimant', 'servedOn', 'reference', 'lawyer', 'nextOn', 'notes'] as const

/** Only what changed is sent (the server audits each field that changes). */
export function updateInput(
  enc: Pick<Encumbrance, 'id'>,
  expectedVersion: number,
  values: EncumbranceFormValues,
  before: EncumbranceFormValues,
): UpdateEncumbranceInput {
  const input: UpdateEncumbranceInput = { id: enc.id, expectedVersion }
  for (const field of DETAIL_FIELDS) {
    if (values[field].trim() === before[field].trim()) continue
    if (field === 'nextOn') input.nextOn = values.nextOn || null
    else input[field] = values[field]
  }
  return input
}

/** Edit has nothing to save until a detail changes. */
export function hasChanges(values: EncumbranceFormValues, before: EncumbranceFormValues): boolean {
  return DETAIL_FIELDS.some((field) => values[field].trim() !== before[field].trim())
}

const FIELDS = ['type', ...DETAIL_FIELDS, 'blocksSales'] as const
type Field = (typeof FIELDS)[number]
const isField = (key: unknown): key is Field => FIELDS.some((f) => f === key)

// Any well-formed ids: the checks below don't depend on which parcel or file.
const SAMPLE_ID = '00000000-0000-7000-8000-000000000000'

export const FUTURE_DATE = 'Enter a date on or before today.'

export type EncumbranceContext = { mode: EncumbranceMode }

export const encumbranceResolver: Resolver<EncumbranceFormValues, EncumbranceContext> = (
  values,
  context,
) => {
  const errors: FieldErrors<EncumbranceFormValues> = {}
  const put = (field: Field, message: string) => {
    errors[field] ??= { type: 'validate', message }
  }
  const today = todayInLagos()
  if (!values.type) put('type', 'Choose what kind of claim this is')
  if (!values.servedOn) put('servedOn', 'Enter the date it was served or lodged')
  else if (values.servedOn > today) put('servedOn', FUTURE_DATE)
  if (values.nextOn && values.servedOn) {
    const problem = nextOnProblem(values.nextOn, values.servedOn, today)
    if (problem) put('nextOn', problem)
  }
  const parsed =
    context?.mode === 'edit'
      ? updateEncumbranceInput.safeParse({
          id: SAMPLE_ID,
          expectedVersion: 1,
          claimant: values.claimant,
          servedOn: values.servedOn,
          reference: values.reference,
          lawyer: values.lawyer,
          nextOn: values.nextOn || null,
          notes: values.notes,
        })
      : recordEncumbranceInput.safeParse(recordInput(SAMPLE_ID, SAMPLE_ID, values))
  for (const issue of parsed.error?.issues ?? []) {
    const [field] = issue.path
    if (isField(field)) put(field, issue.message)
  }
  return Object.keys(errors).length > 0 ? { values: {}, errors } : { values, errors: {} }
}

/** "Hearing" for a court order, "Next date" otherwise (and before a type is chosen). */
export const nextOnLabel = (type: EncumbranceType | ''): string =>
  type ? nextDateLabel(type) : 'Next date'
