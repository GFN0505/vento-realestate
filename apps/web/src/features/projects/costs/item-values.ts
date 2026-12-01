import {
  type AddBoqItemInput,
  addBoqItemInput,
  type BoqItemRow,
  isAmountTooLarge,
  lineAmount,
  type UpdateBoqItemInput,
  updateBoqItemInput,
} from '@vento/shared'
import { quantityText } from './boq-words'
import { naira } from './money-words'

/*
 * Add / edit BoQ item: the fields as typed, checked with the shared schema before sending.
 * Only what the person changed goes in an edit, so a teammate's change to another field stays.
 */

export type ItemMaterial = { id: string; name: string; unit: string }

export type ItemFields = {
  phaseId: string
  description: string
  specification: string
  unit: string
  /** As typed: "18,400" or "2.5". */
  quantity: string
  /** MoneyInput's decimal string. */
  rate: string
  material: ItemMaterial | null
  areaId: string | null
  itemRef: string
  section: string
}

export type FieldProblems = Partial<Record<keyof ItemFields, string>>

export function blankFields(phaseId: string, section = ''): ItemFields {
  return {
    phaseId,
    description: '',
    specification: '',
    unit: '',
    quantity: '',
    rate: '',
    material: null,
    areaId: null,
    itemRef: '',
    section,
  }
}

export function itemFields(item: BoqItemRow): ItemFields {
  return {
    phaseId: item.phaseId,
    description: item.description,
    specification: item.specification ?? '',
    unit: item.unit,
    quantity: quantityText(item.quantity).replace(/,/g, ''),
    rate: item.rate.replace(/\.00$/, ''),
    material: item.material
      ? { id: item.material.id, name: item.material.name, unit: item.unit }
      : null,
    areaId: item.area?.id ?? null,
    itemRef: item.itemRef ?? '',
    section: item.section ?? '',
  }
}

/** "18,400" → "18400": the thousands commas people type go before the schema reads it. */
export const cleanQuantity = (text: string) => text.replace(/[,\s]/g, '')

const QUANTITY = /^\d{1,11}(\.\d{1,3})?$/
const MONEY = /^\d{1,12}(\.\d{1,2})?$/

/** The live working: "18,400 × ₦8,600 = ₦158,240,000", or why there's none yet. */
export function amountLine(quantity: string, rate: string): string | null {
  const q = cleanQuantity(quantity)
  if (!QUANTITY.test(q) || !MONEY.test(rate)) return null
  if (isAmountTooLarge(q, rate)) return 'Quantity × rate is too large. Check both.'
  return `${quantityText(q)} × ${naira(rate)} = ${naira(lineAmount(q, rate))}`
}

type Parsed<T> = { ok: true; input: T } | { ok: false; problems: FieldProblems }

const FIELD_OF: Record<string, keyof ItemFields> = { materialId: 'material', areaId: 'areaId' }

function problemsOf(
  issues: readonly { path: PropertyKey[]; message: string }[],
  f: ItemFields,
): FieldProblems {
  const out: FieldProblems = {}
  // Blank says what's needed, not what shape it takes.
  if (f.quantity.trim() === '') out.quantity = 'Enter the quantity'
  if (f.rate === '') out.rate = 'Enter the rate. Use 0 for a rate-only item'
  for (const issue of issues) {
    const key = String(issue.path[0] ?? '')
    const field = FIELD_OF[key] ?? (key as keyof ItemFields)
    if (field && !out[field]) out[field] = issue.message
  }
  return out
}

function shape(f: ItemFields) {
  return {
    phaseId: f.phaseId,
    description: f.description,
    specification: f.specification,
    unit: f.unit,
    quantity: cleanQuantity(f.quantity),
    rate: f.rate,
    materialId: f.material?.id ?? null,
    areaId: f.areaId,
    itemRef: f.itemRef,
    section: f.section,
  }
}

export function addInput(projectId: string, f: ItemFields): Parsed<AddBoqItemInput> {
  const parsed = addBoqItemInput.safeParse({ projectId, ...shape(f) })
  return parsed.success
    ? { ok: true, input: parsed.data }
    : { ok: false, problems: problemsOf(parsed.error.issues, f) }
}

/** Only the fields that differ from the item as opened. */
export function updateInput(
  item: BoqItemRow,
  initial: ItemFields,
  f: ItemFields,
): Parsed<UpdateBoqItemInput> {
  const before = shape(initial)
  const now = shape(f)
  const changed = Object.fromEntries(
    Object.entries(now).filter(([key, value]) => before[key as keyof typeof before] !== value),
  )
  // The schema checks quantity × rate only with both: send the other one too when one moved.
  if ('quantity' in changed || 'rate' in changed)
    Object.assign(changed, { quantity: now.quantity, rate: now.rate })
  const parsed = updateBoqItemInput.safeParse({
    id: item.id,
    expectedVersion: item.version,
    ...changed,
  })
  return parsed.success
    ? { ok: true, input: parsed.data }
    : { ok: false, problems: problemsOf(parsed.error.issues, f) }
}

/**
 * After someone else saved first: the latest item underneath, with this person's own changes
 * (fields that differ from what they opened) kept on top.
 */
export function rebaseFields(
  initial: ItemFields,
  current: ItemFields,
  latest: ItemFields,
): ItemFields {
  const out = { ...latest }
  for (const key of Object.keys(current) as (keyof ItemFields)[]) {
    if (JSON.stringify(current[key]) !== JSON.stringify(initial[key])) {
      Object.assign(out, { [key]: current[key] })
    }
  }
  return out
}

export const sameFields = (a: ItemFields, b: ItemFields) => JSON.stringify(a) === JSON.stringify(b)
