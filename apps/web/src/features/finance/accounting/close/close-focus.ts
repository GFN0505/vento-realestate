/*
 * Where focus goes on Month locking once a sheet closes or a request ends (plan §7): the button
 * that opened the sheet while it's still there, else the nearest heading. Ids, not refs, because
 * the sheets live in their own chunk.
 */

export const CLOSE_IDS = {
  title: 'close-title',
  month: 'close-month',
  lock: 'close-lock',
  lockMany: 'close-lock-many',
  reopen: 'close-reopen',
  history: 'close-history',
  waiting: 'close-reopen-waiting',
} as const

type Target = keyof typeof CLOSE_IDS

/** Focuses the first of `targets` on the page; an element that's off is passed over. */
export function focusFirst(...targets: Target[]): void {
  for (const t of targets) {
    const el = document.getElementById(CLOSE_IDS[t])
    if (el && !(el instanceof HTMLButtonElement && el.disabled)) {
      el.focus()
      return
    }
  }
}
