/*
 * Where focus lands on FX rates when what had it goes: a rate's ⋯ (marked with its id), else
 * Add rate (the header's, or the empty state's).
 */

export const MENU_ATTR = 'data-fx-menu'
export const ADD_ATTR = 'data-fx-add'

/** The Add rate on screen, if this person may add. */
export const addRateButton = () => document.querySelector<HTMLElement>(`[${ADD_ATTR}]`)

/** After the list reads again: the rate's ⋯ if it is still listed, else Add rate. */
export function focusRate(id: string) {
  requestAnimationFrame(() => {
    const menu = document.querySelector<HTMLElement>(`[${MENU_ATTR}="${CSS.escape(id)}"]`)
    ;(menu ?? addRateButton())?.focus()
  })
}
