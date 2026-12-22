import { lazy, Suspense } from 'react'
import type { LogCallSheetProps } from './log-call-sheet'

/*
 * Log call comes in its own chunk (the outcomes, the promise date and the note), downloaded when someone heads for the button.
 */

let sheetPromise: Promise<typeof import('./log-call-sheet')> | null = null

/** A failed download (offline) is forgotten, so the next attempt refetches. */
function loadSheet() {
  sheetPromise ??= import('./log-call-sheet').catch((error: unknown) => {
    sheetPromise = null
    throw error
  })
  return sheetPromise
}

/** Starts the download on hover or focus of the button that opens it. */
export function preloadLogCall(): void {
  loadSheet().catch(() => {
    // Offline: opening the sheet tries again.
  })
}

const Sheet = lazy(() => loadSheet().then((m) => ({ default: m.LogCallSheet })))

/** Mounts nothing until first opened, then stays mounted so it can slide out. */
export function LazyLogCallSheet(props: LogCallSheetProps) {
  if (!props.open && sheetPromise === null) return null
  return (
    <Suspense fallback={null}>
      <Sheet {...props} />
    </Suspense>
  )
}
