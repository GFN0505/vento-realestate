import { FIELD_ORDER, type VendorProblems } from './vendor-values'

/**
 * Puts the cursor on a sheet's field `${formId}-${key}`. A chip group (kind, roles, trades, body)
 * gets focus on its first control that can take it; on phones the field is brought to the middle
 * of the sheet, clear of the keyboard and the sticky footer.
 */
export function focusField(formId: string, key: string): void {
  requestAnimationFrame(() => {
    const el = document.getElementById(`${formId}-${key}`)
    const target =
      el instanceof HTMLFieldSetElement
        ? el.querySelector<HTMLElement>('input:not(:disabled), button:not(:disabled)')
        : el
    target?.scrollIntoView({ block: 'center' })
    target?.focus({ preventScroll: true })
  })
}

/** After a refused save, the first field with a problem, in the vendor sheet's order. */
export function focusFirstProblem(formId: string, problems: VendorProblems): void {
  const first = FIELD_ORDER.find((k) => problems[k])
  if (first) focusField(formId, first)
}
