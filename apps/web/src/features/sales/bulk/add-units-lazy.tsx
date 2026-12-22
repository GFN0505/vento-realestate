import { lazy, Suspense } from 'react'

/*
 * Add units comes in its own chunk (with the shared schema), fetched when someone heads for the
 * button, never with the grid.
 */

let promise: Promise<typeof import('./add-units-sheet')> | null = null
const load = () => {
  promise ??= import('./add-units-sheet').catch((error: unknown) => {
    promise = null
    throw error
  })
  return promise
}

/** On hover or focus of **Add units**. */
export const preloadAddUnits = () => void load().catch(() => {})

const Sheet = lazy(() => load().then((m) => ({ default: m.AddUnitsSheet })))

export type AddUnitsSheetProps = {
  open: boolean
  /** The project the units go into; without one the sheet asks which. */
  projectId: string | undefined
  /** A project picked in the sheet: the page behind follows it. */
  onProject?: (projectId: string) => void
  onClose: () => void
}

export function LazyAddUnits(props: AddUnitsSheetProps) {
  if (!props.open && promise === null) return null
  return (
    <Suspense fallback={null}>
      <Sheet {...props} />
    </Suspense>
  )
}
