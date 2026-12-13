import { lazy, Suspense } from 'react'

/* ⌘K's **Reserve a unit** sheet, in its own chunk, fetched when it opens. */

const Sheet = lazy(() => import('./reserve-sheet').then((m) => ({ default: m.ReserveSheet })))

export type ReserveSheetProps = {
  open: boolean
  /** The shell's project narrows the units; none lists every project's. */
  projectId: string | undefined
  onClose: () => void
  /** Reserved: the unit opens with its hold. */
  onReserved: (unitId: string) => void
}

export function LazyReserveSheet(props: ReserveSheetProps) {
  if (!props.open) return null
  return (
    <Suspense fallback={null}>
      <Sheet {...props} />
    </Suspense>
  )
}
