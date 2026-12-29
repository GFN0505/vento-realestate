import { useEffect, useLayoutEffect, useRef } from 'react'

/** What a sheet opened from (set by a menu item, whose own element leaves with the menu). */
let remembered: HTMLElement | null = null
export const rememberOpener = (el: HTMLElement | null) => {
  remembered = el
}

/**
 * A sheet opened from the address has no trigger of its own: focus goes back to what opened it
 * once it closes, or to `fallback()` when that has gone (a row that left the list). The opener is
 * taken before the sheet moves focus inside it.
 */
export function useReturnFocus(open: boolean, fallback: () => HTMLElement | null) {
  const opener = useRef<HTMLElement | null>(null)
  const was = useRef(open)
  const fallbackRef = useRef(fallback)
  fallbackRef.current = fallback
  useLayoutEffect(() => {
    if (open && !was.current) {
      const active = document.activeElement
      opener.current = remembered ?? (active instanceof HTMLElement ? active : null)
      remembered = null
    }
  }, [open])
  useEffect(() => {
    if (!open && was.current) {
      const back = opener.current
      requestAnimationFrame(() => {
        const target = back?.isConnected ? back : fallbackRef.current()
        target?.focus()
      })
    }
    was.current = open
  }, [open])
}
