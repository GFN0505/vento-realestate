import {
  type NigerianState,
  normaliseTaxId,
  STATE_REQUIRED_MESSAGE,
  taxIdProblem,
  type UpdateVendorTaxInput,
  type VendorTaxDetails,
  type VendorTaxIdForm,
} from '@vento/shared'

/*
 * The vendor tax sheet's values (plan §7, decision 0081). A person's tax ID is never read back:
 * the sheet keeps it, removes it or takes a new one typed here, checked by digit count with words
 * that never repeat it. No zod, so the sheet's chunk stays light; the server checks the same.
 */

export type TaxIdChoice = 'keep' | 'remove' | 'set'

export type TaxFields = {
  resident: boolean
  state: NigerianState | ''
  smallBusiness: boolean
  taxId: TaxIdChoice
  form: VendorTaxIdForm
  number: string
}

export type TaxProblems = Partial<Record<'state' | 'number', string>>

export function taxFields(v: VendorTaxDetails): TaxFields {
  return {
    resident: v.resident,
    state: v.state ?? '',
    smallBusiness: v.smallBusiness,
    taxId: 'keep',
    form: v.taxId?.form === 'tax_id' ? 'tax_id' : 'nin',
    number: '',
  }
}

type Checked = { ok: true; input: UpdateVendorTaxInput } | { ok: false; problems: TaxProblems }

/** The checked input. A person resident in Nigeria needs their state (WHT goes to that state). */
export function taxInput(v: VendorTaxDetails, f: TaxFields): Checked {
  const problems: TaxProblems = {}
  const person = v.kind === 'individual'
  if (person && f.resident && f.state === '') problems.state = STATE_REQUIRED_MESSAGE
  if (person && f.taxId === 'set') {
    const problem = taxIdProblem(f.form, f.number)
    if (problem) problems.number = problem
  }
  if (Object.keys(problems).length > 0) return { ok: false, problems }
  return {
    ok: true,
    input: {
      vendorId: v.vendorId,
      version: v.version,
      resident: f.resident,
      state: f.resident && f.state !== '' ? f.state : null,
      smallBusiness: f.smallBusiness,
      taxId:
        !person || f.taxId === 'keep'
          ? { action: 'keep' }
          : f.taxId === 'remove'
            ? { action: 'remove' }
            : { action: 'set', form: f.form, number: normaliseTaxId(f.number) },
    },
  }
}

/** Whether anything changed (the discard guard). The typed number counts once anything's typed. */
export function taxDirty(a: TaxFields, b: TaxFields): boolean {
  return (
    a.resident !== b.resident ||
    a.state !== b.state ||
    a.smallBusiness !== b.smallBusiness ||
    a.taxId !== b.taxId ||
    (b.taxId === 'set' && (b.number !== '' || a.form !== b.form))
  )
}
