import { lazy, Suspense } from 'react'
import type { EncumbranceSheetsProps } from './encumbrance/encumbrance-sheets'

/*
 * Add, Edit and Clear encumbrance live in their own chunk, downloaded on hover or focus of an
 * action (or at once when the address already holds one of them), never with the page.
 */

let sheetsPromise: Promise<typeof import('./encumbrance/encumbrance-sheets')> | null = null

/** A failed download (offline) is forgotten, so the next attempt refetches. */
function loadSheets() {
  sheetsPromise ??= import('./encumbrance/encumbrance-sheets').catch((error: unknown) => {
    sheetsPromise = null
    throw error
  })
  return sheetsPromise
}

export function preloadEncumbranceSheets(): void {
  loadSheets().catch(() => {
    // Offline: opening the sheet tries again.
  })
}

const Sheets = lazy(() => loadSheets().then((m) => ({ default: m.EncumbranceSheets })))

const OURS = new Set(['encumbrance', 'encumbrance-edit', 'clear'])

/** Mounts nothing until one is first opened, then stays mounted so it can slide out. */
export function LazyEncumbranceSheets(props: EncumbranceSheetsProps) {
  const opening = props.sheet !== undefined && OURS.has(props.sheet)
  if (!opening && sheetsPromise === null) return null
  return (
    <Suspense fallback={null}>
      <Sheets {...props} />
    </Suspense>
  )
}
