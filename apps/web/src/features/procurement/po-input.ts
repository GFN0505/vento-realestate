import {
  type CreatePoInput,
  createPoInput,
  type PoDetail,
  type UpdatePoInput,
  updatePoInput,
} from '@vento/shared'
import { cleanQuantity } from '@/features/projects/costs/item-values'
import { lineRate, type PoDefaults, type PoForm } from './po-values'

/*
 * The PO form as the API takes it: defaults resolved, quantities cleaned, then the shared
 * schema's checks, each problem keyed by its field ("lines.0.quantity") for the form to show.
 */

export type PoProblems = Record<string, string>

function shape(f: PoForm, d: PoDefaults) {
  return {
    deliverBy: f.deliverBy,
    areaId: f.areaId,
    siteContactName: f.siteContactName ?? d.lastDeliverTo?.siteContactName ?? '',
    siteContactPhone: f.siteContactPhone ?? d.lastDeliverTo?.siteContactPhone ?? '',
    paymentTerms: f.paymentTerms ?? d.paymentTerms ?? '',
    lines: f.lines.map((l, i) => ({
      requestLineId: l.requestLineId,
      boqItemId: l.boqItemId,
      phaseId: l.phaseId,
      kind: l.kind,
      description: l.description,
      unit: l.unit,
      quantity: cleanQuantity(l.quantity),
      rate: lineRate(l, i, d),
      materialId: l.materialId,
    })),
  }
}

function problemsOf(issues: readonly { path: PropertyKey[]; message: string }[], f: PoForm) {
  const out: PoProblems = {}
  if (!f.vendor) out.vendor = 'Choose the vendor'
  f.lines.forEach((l, i) => {
    if (l.quantity.trim() === '') out[`lines.${i}.quantity`] = 'Enter the quantity'
  })
  for (const issue of issues) {
    const key = issue.path.map(String).join('.')
    if (key && !out[key]) out[key] = issue.message
  }
  return out
}

type Parsed<T> = { ok: true; input: T } | { ok: false; problems: PoProblems }

export function createInput(projectId: string, f: PoForm, d: PoDefaults): Parsed<CreatePoInput> {
  const parsed = createPoInput.safeParse({
    projectId,
    vendorId: f.vendor?.id ?? '',
    ...shape(f, d),
  })
  if (parsed.success && f.vendor) return { ok: true, input: parsed.data }
  return { ok: false, problems: problemsOf(parsed.error?.issues ?? [], f) }
}

/** `base` is the draft as the form last knew it: its version, taken once, never refreshed. */
export function updateInput(
  base: Pick<PoDetail, 'id' | 'version'>,
  f: PoForm,
  d: PoDefaults,
): Parsed<UpdatePoInput> {
  const parsed = updatePoInput.safeParse({
    id: base.id,
    expectedVersion: base.version,
    vendorId: f.vendor?.id,
    ...shape(f, d),
  })
  if (parsed.success && f.vendor) return { ok: true, input: parsed.data }
  return { ok: false, problems: problemsOf(parsed.error?.issues ?? [], f) }
}
