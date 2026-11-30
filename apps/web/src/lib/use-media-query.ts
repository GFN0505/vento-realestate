import { useLayoutEffect, useState, useSyncExternalStore } from 'react'

/** Live `matchMedia`, right on the first render (no flash of the other layout). */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (listener) => {
      const list = window.matchMedia(query)
      list.addEventListener('change', listener)
      return () => list.removeEventListener('change', listener)
    },
    () => window.matchMedia(query).matches,
    () => false,
  )
}

/** Below 768px: cards instead of tables, full-height sheets (spec). */
export const PHONE_QUERY = '(max-width: 767px)'

/** Marks a phone's sticky action bar, so a page can fill the screen down to it. */
export const STICKY_BAR = 'data-sticky-bar'

/**
 * Phones: the height from an element's top (as the page loads, unscrolled) down to the sticky
 * action bar, or the tab bar without one; null elsewhere. For a map that fills the screen under
 * the page's controls (Land & title's Map view). Kept beside the media queries it goes with.
 */
export function useHeightToBottomBar(active: boolean, minimum: number) {
  const [element, setElement] = useState<HTMLElement | null>(null)
  const [height, setHeight] = useState<number | null>(null)
  useLayoutEffect(() => {
    if (!active || !element) return setHeight(null)
    const measure = () => {
      const top = element.getBoundingClientRect().top + window.scrollY
      const bar = document.querySelector(`[${STICKY_BAR}]`)?.getBoundingClientRect().top
      const bottom = bar ?? window.innerHeight
      setHeight(Math.max(minimum, Math.round(bottom - top - 12)))
    }
    measure()
    window.addEventListener('resize', measure)
    // The header, toolbar and notices above it can get taller (a wrapped chip row, a notice line).
    const above = new ResizeObserver(measure)
    for (
      let node: Element | null = element;
      node && node !== document.body;
      node = node.parentElement
    ) {
      for (let sib = node.previousElementSibling; sib; sib = sib.previousElementSibling) {
        above.observe(sib)
      }
    }
    return () => {
      window.removeEventListener('resize', measure)
      above.disconnect()
    }
  }, [active, element, minimum])
  return { ref: setElement, height }
}
