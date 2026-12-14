// Small DOM helpers for the application form's script. No framework: the page is the API's HTML
// (decision 0046) and this script only adds to it.

export const $ = <T extends Element = HTMLElement>(selector: string, root: ParentNode = document) =>
  root.querySelector<T>(selector)

export const $$ = <T extends Element = HTMLElement>(
  selector: string,
  root: ParentNode = document,
) => Array.from(root.querySelectorAll<T>(selector))

/** An element with text content only: nothing typed or returned is ever parsed as HTML here. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  text = '',
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v)
  if (text) node.textContent = text
  return node
}

/** Says something to screen readers through the page's polite live region. */
export function announce(message: string): void {
  const live = $('#live')
  if (!live) return
  // Cleared first so the same words said twice are read twice.
  live.textContent = ''
  window.setTimeout(() => {
    live.textContent = message
  }, 50)
}
