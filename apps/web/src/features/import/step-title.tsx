import { type ReactNode, type RefObject, useEffect, useRef } from 'react'

/**
 * A step's heading. Focus moves to it when the step appears (C5), so a screen reader hears where
 * the person is and the keyboard starts at the top of the new step. `headingRef` lets a dialog
 * return focus here (the Summary after Undo, UI review 1).
 */
export function StepTitle({
  id,
  children,
  headingRef,
}: {
  id: string
  children: ReactNode
  headingRef?: RefObject<HTMLHeadingElement | null>
}) {
  const own = useRef<HTMLHeadingElement>(null)
  const ref = headingRef ?? own
  useEffect(() => {
    ref.current?.focus({ preventScroll: true })
  }, [ref])
  return (
    <h2
      ref={ref}
      id={id}
      tabIndex={-1}
      className="font-heading font-semibold text-lg outline-hidden"
    >
      {children}
    </h2>
  )
}
