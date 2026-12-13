/** After a refused submit: focus the first field marked invalid in the form, once it has rendered. */
export function focusFirst(formId: string) {
  requestAnimationFrame(() => {
    const scope = document.querySelector(`[data-form="${CSS.escape(formId)}"]`)
    scope?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  })
}
