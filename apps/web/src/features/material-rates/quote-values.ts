import { type AddRateInput, addRateInput } from '@vento/shared'
import type { PickedVendor } from '@/features/vendors/vendor-picker'
import type { PickedMaterial } from './material-picker'

/** Add quote: the fields as typed, checked with the shared schema before sending. */

export type QuoteFields = {
  material: PickedMaterial | null
  rate: string
  rateOn: string
  supplierName: string
  /** A vendor from the vendors list (with procurement); its name is the supplier. */
  vendor: PickedVendor | null
  note: string
}

export type QuoteProblems = Partial<Record<keyof QuoteFields, string>>

export const blankQuote = (today: string, material: PickedMaterial | null = null): QuoteFields => ({
  material,
  rate: '',
  rateOn: today,
  supplierName: '',
  vendor: null,
  note: '',
})

export function quoteInput(
  f: QuoteFields,
): { ok: true; input: AddRateInput } | { ok: false; problems: QuoteProblems } {
  const problems: QuoteProblems = {}
  if (!f.material) problems.material = 'Choose a material, or create one'
  if (f.rate === '') problems.rate = 'Enter the rate'
  const parsed = addRateInput.safeParse({
    materialId: f.material?.id ?? '',
    rate: f.rate,
    rateOn: f.rateOn,
    supplierName: f.vendor ? f.vendor.name : f.supplierName,
    ...(f.vendor && { vendorId: f.vendor.id }),
    note: f.note,
  })
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const path = issue.path[0]
      const key =
        path === 'materialId'
          ? 'material'
          : path === 'vendorId'
            ? 'vendor'
            : (path as keyof QuoteFields)
      if (key && !problems[key])
        problems[key] =
          key === 'rateOn' && !f.rateOn ? 'Enter the date of the price' : issue.message
    }
  }
  if (Object.keys(problems).length > 0 || !parsed.success) return { ok: false, problems }
  return { ok: true, input: parsed.data }
}
