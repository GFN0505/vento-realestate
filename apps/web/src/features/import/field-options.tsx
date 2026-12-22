import type { ImportFields } from './import-fields'

/**
 * A column's field choices: the kind's fields in order, or under their groups' headings. A
 * locked group's fields show but can't be picked; the step says why.
 */
export function FieldOptions<F extends string>({ fields }: { fields: ImportFields<F> }) {
  const option = (f: F, disabled?: boolean) => (
    <option key={f} value={f} disabled={disabled}>
      {fields.labels[f]}
    </option>
  )
  if (!fields.groups) return fields.order.map((f) => option(f))
  return fields.groups.map((g) => (
    <optgroup key={g.label} label={g.label}>
      {g.fields.map((f) => option(f, Boolean(g.locked)))}
    </optgroup>
  ))
}
