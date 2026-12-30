/*
 * Focus that waits for its element (Finance slice 10): after Send for approval the waiting note
 * only arrives with the next read, and after Cancel request so does ⋯. Until then focus rests on
 * the card's heading; the element takes it when it mounts, if nothing else was focused since.
 */

const wanted = new Map<string, HTMLElement | null>()

/** Ask for `key` to take focus when it shows; `resting` holds it meanwhile. */
export function focusLater(key: string, resting: HTMLElement | null) {
  resting?.focus()
  wanted.set(key, resting)
}

/** On mount: takes the focus asked for, unless the person moved it elsewhere meanwhile. */
export function takeFocus(key: string, el: HTMLElement | null) {
  if (!el || !wanted.has(key)) return
  const resting = wanted.get(key) ?? null
  wanted.delete(key)
  const active = document.activeElement
  if (active === resting || active === document.body || active === null) el.focus()
}

/** A DOM-safe piece from a period: "2026-12-<company>-Akwa-Ibom". */
export const periodDomKey = (month: string, entityId: string, state: string | null) =>
  `${month}-${entityId}-${state ?? 'nrs'}`.replace(/[^A-Za-z0-9_-]/g, '-')

/** The card heading of whatever `el` sits in (focus's resting place). */
export const cardHeadingOf = (el: Element | null) =>
  el?.closest('section')?.querySelector<HTMLElement>('h3[tabindex]') ?? null
