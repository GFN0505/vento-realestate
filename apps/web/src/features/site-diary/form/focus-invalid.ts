/**
 * After a refused save, focus the first field with a problem in the order the form shows them.
 * React Hook Form focuses by registration, and the chip groups (time lost, kind of issue) have no
 * input to register, so it would skip past them to a later field. A chip group gets focus on its
 * chosen chip, else its first one.
 */
export function focusFirstInvalid(root: HTMLElement | null): HTMLElement | null {
  const first = root?.querySelector<HTMLElement>('[aria-invalid="true"]')
  if (!first) return null
  const target =
    first.tagName === 'FIELDSET'
      ? (first.querySelector<HTMLElement>('button[aria-pressed="true"]') ??
        first.querySelector<HTMLElement>('button'))
      : first
  target?.focus()
  // The phone's Save bar covers the bottom of the screen: keep the field in the middle.
  target?.scrollIntoView?.({ block: 'center' })
  return target ?? null
}
