import { COMMON_UNITS } from '@vento/shared'

export const UNIT_LIST_ID = 'common-units'

/**
 * The unit fields' suggestions: units already used on this BoQ first, then the common ones (any
 * 1–16 characters are accepted). A native combobox: the input keeps its own keyboard.
 */
export function UnitList({ inUse = [] }: { inUse?: readonly string[] }) {
  const units = [...new Set([...inUse, ...COMMON_UNITS])]
  return (
    <datalist id={UNIT_LIST_ID}>
      {units.map((u) => (
        <option key={u} value={u} />
      ))}
    </datalist>
  )
}
