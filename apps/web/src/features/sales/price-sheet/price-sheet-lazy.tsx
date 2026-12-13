import { lazy, Suspense } from 'react'

/*
 * The price sheet sheet comes in its own chunk, fetched when someone heads for **Price sheet**
 * (hover, focus, press) or opens a link to it, never with the grid.
 */

let promise: Promise<typeof import('./price-sheet-sheet')> | null = null
const load = () => {
  promise ??= import('./price-sheet-sheet').catch((error: unknown) => {
    promise = null
    throw error
  })
  return promise
}

export const preloadPriceSheet = () => void load().catch(() => {})

const PriceSheetSheet = lazy(() => load().then((m) => ({ default: m.PriceSheetSheet })))

export type PriceSheetSheetProps = {
  open: boolean
  /** The shell's project; none asks for one in the sheet. */
  projectId: string | undefined
  onClose: () => void
}

export function LazyPriceSheet(props: PriceSheetSheetProps) {
  if (!props.open && !promise) return null
  return (
    <Suspense fallback={null}>
      <PriceSheetSheet {...props} />
    </Suspense>
  )
}
