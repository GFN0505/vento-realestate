import { type UnitDetail, type UpdateUnitInput, updateUnitInput } from '@vento/shared'
import { problemsOf } from '../form-parts'

/** Edit unit's fields as typed; checked with the shared schema before sending. */
export type UnitFields = {
  number: string
  blockName: string
  typeId: string
  sizeSqm: string
  notes: string
}

export type UnitProblems = Partial<Record<keyof UnitFields, string>>

export const UNIT_FIELD_ORDER: readonly (keyof UnitFields)[] = [
  'number',
  'blockName',
  'typeId',
  'sizeSqm',
  'notes',
]

/** "180.00" shows as "180". */
const sizeShown = (size: string) => size.replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')

export const unitFields = (u: UnitDetail): UnitFields => ({
  number: u.number,
  blockName: u.area?.name ?? '',
  typeId: u.type.id,
  sizeSqm: sizeShown(u.sizeSqm),
  notes: u.notes ?? '',
})

type Checked = { ok: true; input: UpdateUnitInput } | { ok: false; problems: UnitProblems }

/** Only what changed since the sheet opened, against the version it read. */
export function updateUnitValues(
  initial: UnitFields,
  f: UnitFields,
  unit: Pick<UnitDetail, 'id' | 'version'>,
): Checked {
  const input: UpdateUnitInput = { id: unit.id, expectedVersion: unit.version }
  if (f.number.trim().toUpperCase() !== initial.number.toUpperCase()) input.number = f.number
  if (f.blockName.trim().toLowerCase() !== initial.blockName.toLowerCase())
    input.blockName = f.blockName.trim() || null
  if (f.typeId !== initial.typeId) input.typeId = f.typeId
  if (f.sizeSqm.trim() !== initial.sizeSqm) input.sizeSqm = f.sizeSqm
  if (f.notes.trim() !== initial.notes.trim()) input.notes = f.notes
  const parsed = updateUnitInput.safeParse(input)
  return parsed.success
    ? { ok: true, input }
    : { ok: false, problems: problemsOf(parsed.error) as UnitProblems }
}

/** After Check the latest: the latest unit, with this person's own changes kept on top. */
export function rebaseUnit(initial: UnitFields, mine: UnitFields, latest: UnitFields): UnitFields {
  const out = { ...latest }
  for (const key of UNIT_FIELD_ORDER) if (mine[key] !== initial[key]) out[key] = mine[key]
  return out
}
