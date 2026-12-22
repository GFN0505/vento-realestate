import { useEffect, useState } from 'react'

/**
 * Focus goes back to the button that opened a lazy confirm. These confirms unmount at once when
 * closed (their address changes), so Radix's own close focus never runs and focus would fall to
 * the page. Opened from a link (Home's ?allocate=1), there is no opener and focus stays put.
 */
export function useOpenerFocus() {
  const [opener] = useState(() => {
    const active = document.activeElement
    return active instanceof HTMLElement && active !== document.body ? active : null
  })
  useEffect(
    () => () => {
      requestAnimationFrame(() => {
        const lost = document.activeElement === null || document.activeElement === document.body
        if (lost && opener?.isConnected) opener.focus()
      })
    },
    [opener],
  )
}
