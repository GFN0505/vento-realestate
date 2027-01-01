/*
 * Where focus goes once a notice is recorded from Transfers to check (B4): the next notice in the
 * list, else the one before it, else the page's heading, so a keyboard carries on down the list.
 */

/** The rows after this one, then the ones before it (nearest first), read before it closes. */
export function rowsAround(id: string | undefined): string[] {
  const ids = [...document.querySelectorAll<HTMLElement>('[data-notice-id]')].map(
    (el) => el.dataset.noticeId ?? '',
  )
  const i = id ? ids.indexOf(id) : -1
  return i < 0 ? [] : [...ids.slice(i + 1), ...ids.slice(0, i).reverse()]
}

/** The first of them still in the list, else the heading. */
export function focusRowOrHeading(ids: readonly string[]) {
  for (const id of ids) {
    const row = document.querySelector<HTMLElement>(`[data-notice-id="${id}"]`)
    if (row) return row.focus()
  }
  const heading = document.querySelector<HTMLElement>('h1')
  if (!heading) return
  heading.tabIndex = -1
  heading.focus()
}

/**
 * Once every sheet has gone (Radix hands focus back as a sheet unmounts, and the receipt sheet
 * and the notice's close together), the next row or the heading; gives up waiting after 5 s.
 */
export function focusWhenSheetsClose(ids: readonly string[]) {
  let tries = 0
  const tick = () => {
    if (document.querySelector('[role="dialog"]') && tries++ < 100) {
      setTimeout(tick, 50)
      return
    }
    requestAnimationFrame(() => focusRowOrHeading(ids))
  }
  setTimeout(tick, 50)
}
