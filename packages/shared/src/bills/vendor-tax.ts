import { TAX_ID_DIGITS, TAX_ID_FORM_LABELS, type VendorTaxIdForm } from './catalog'

// An individual vendor's tax ID (decision 0081): a NIN (11 digits) or the 13-digit Tax ID the
// NRS and JRB issue. Sealed through apps/api/src/pii/; shown only as its form and last 4. The
// words below never repeat the number (0041). No zod, so the sheet's chunk stays light.

/** Spaces, dashes and dots people type between groups are dropped; anything else stays to refuse. */
export function normaliseTaxId(typed: string): string {
  return typed.replace(/[\s\-.]/g, '')
}

/**
 * Why a typed number can't be this form, or null when it can: "A NIN has 11 digits. This one has
 * 9." Counts digits only, never echoes them.
 */
export function taxIdProblem(form: VendorTaxIdForm, typed: string): string | null {
  const number = normaliseTaxId(typed)
  const label = TAX_ID_FORM_LABELS[form]
  if (number === '') return `Enter the ${label}.`
  if (!/^[0-9]+$/.test(number)) return `A ${label} has digits only.`
  const want = TAX_ID_DIGITS[form]
  if (number.length !== want) {
    return `A ${label} has ${want} digits. This one has ${number.length}.`
  }
  return null
}

/** The last 4 kept beside the sealed number. */
export const taxIdLast4 = (normalised: string): string => normalised.slice(-4)

/** "NIN ••••3921", "Tax ID ••••0417", "TIN ••••0001" (a company's, from its contact). */
export function taxIdMaskText(form: VendorTaxIdForm | 'company_tin', last4: string): string {
  return `${TAX_ID_FORM_LABELS[form]} ••••${last4}`
}

/** A company's TIN on its contact, digits only, for its last 4 ("20417765-0001" → "0001"). */
export function companyTinLast4(tin: string): string {
  return tin.replace(/[^0-9]/g, '').slice(-4)
}
