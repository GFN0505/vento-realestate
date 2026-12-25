import { useLayoutEffect, useState } from 'react'

// A scrollbar appearing takes about 15 px off the page; this much slack keeps a width sitting on
// a step from flipping its layout (and the scrollbar with it) back and forth.
const SLACK = 4

/**
 * How many of `steps` (px, smallest first) an element's width reaches, measured before paint and
 * on every resize; null until laid out (hidden, or a test's DOM). Only the step is kept, so a
 * resize within a step renders nothing. For layouts that follow their own width rather than the
 * screen's: beside the sidebar and Accounting's section card, 1024 px leaves the page about 460.
 */
export function useWidthStep(steps: readonly number[]) {
  const [element, setElement] = useState<HTMLElement | null>(null)
  const [step, setStep] = useState<number | null>(null)
  const key = steps.join(',')
  useLayoutEffect(() => {
    if (!element) return
    const points = key.split(',').map(Number)
    const measure = () => {
      const width = element.getBoundingClientRect().width
      setStep(width > 0 ? points.filter((px) => width + SLACK >= px).length : null)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [element, key])
  return { ref: setElement, step }
}

/** Whether an element is narrower than `px`; not laid out counts as wide (the default layout). */
export function useNarrow(px: number) {
  const { ref, step } = useWidthStep([px])
  return { ref, narrow: step === 0 }
}
