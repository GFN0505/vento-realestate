import { useLayoutEffect, useState } from 'react'

/**
 * Whether an element is narrower than `px`, measured before paint and on every resize. For a
 * layout that follows its own width rather than the screen's: beside the sidebar and Accounting's
 * section card, a 1024 px screen leaves the entry about 460 px.
 */
export function useNarrow(px: number) {
  const [element, setElement] = useState<HTMLElement | null>(null)
  const [narrow, setNarrow] = useState(false)
  useLayoutEffect(() => {
    if (!element) return
    const measure = () => {
      const width = element.getBoundingClientRect().width
      // 0 = not laid out (hidden, or a test's DOM): keep the default layout.
      setNarrow(width > 0 && width < px)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [element, px])
  return { ref: setElement, narrow }
}
