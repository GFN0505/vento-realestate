import {
  DECLARED_ON_FUTURE_MESSAGE,
  DECLARED_ON_REQUIRED_MESSAGE,
  type NigerianState,
  normaliseTaxId,
  STATE_REQUIRED_MESSAGE,
  taxIdProblem,
  type UpdateVendorTaxInput,
  type VendorTaxDetails,
  type VendorTaxIdForm,
} from '@vento/shared'
import { todayInLagos } from '@vento/ui/lib/format'

/*
 * The vendor tax sheet's values (plan §7, decision 0081). A person's tax ID is never read back:
 * the sheet keeps it, removes it or takes a new one typed here, checked by digit count with words
 * that never repeat it. No zod, so the sheet's chunk stays light; the server checks the same.
 */

export type TaxIdChoice = 'keep' | 'remove' | 'set'

export type TaxFields = {
  resident: boolean
  state: NigerianState | ''
  /** Declared a small company (decision 0083): companies only, with the day. */
  smallBusiness: boolean
  declaredOn: string
  taxId: TaxIdChoice
  form: VendorTaxIdForm
  number: string
}

export type TaxProblems = Partial<Record<'state' | 'declaredOn' | 'number', string>>

export function taxFields(v: VendorTaxDetails): TaxFields {
  return {
    resident: v.resident,
    state: v.state ?? '',
    smallBusiness: v.kind === 'company' && v.smallBusiness,
    declaredOn: v.smallCompanyDeclaredOn ?? '',
    taxId: 'keep',
    form: v.taxId?.form === 'tax_id' ? 'tax_id' : 'nin',
    number: '',
  }
}

type Checked = { ok: true; input: UpdateVendorTaxInput } | { ok: false; problems: TaxProblems }

/**
 * The checked input. A person resident in Nigeria needs their state (WHT goes to that state); a
 * company declared small needs the day it declared, not after today. A person is never declared
 * (0083): an old tick on one is cleared on save.
 */
export function taxInput(v: VendorTaxDetails, f: TaxFields, today = todayInLagos()): Checked {
  const problems: TaxProblems = {}
  const person = v.kind === 'individual'
  const declared = !person && f.smallBusiness
  if (person && f.resident && f.state === '') problems.state = STATE_REQUIRED_MESSAGE
  if (declared && f.declaredOn === '') problems.declaredOn = DECLARED_ON_REQUIRED_MESSAGE
  else if (declared && f.declaredOn > today) problems.declaredOn = DECLARED_ON_FUTURE_MESSAGE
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
      smallBusiness: declared,
      smallCompanyDeclaredOn: declared ? f.declaredOn : null,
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
    (b.smallBusiness && a.declaredOn !== b.declaredOn) ||
    a.taxId !== b.taxId ||
    (b.taxId === 'set' && (b.number !== '' || a.form !== b.form))
  )
}
