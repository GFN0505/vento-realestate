import { type ComponentType, lazy, Suspense, useState } from 'react'
import type { FxSheetsProps } from './fx-sheets'

/*
 * Add, Correct and Withdraw arrive in their own chunk, fetched once the address asks for one
 * (or something that opens one is hovered), so the page stays light. Kept mounted after that,
 * for the slide-out.
 */

let chunk: Promise<typeof import('./fx-sheets')> | null = null
export function loadFxSheets() {
  chunk ??= import('./fx-sheets').catch((error: unknown) => {
    // A failed download (offline) is forgotten, so the next try fetches again.
    chunk = null
    throw error
  })
  return chunk
}

const Sheets: ComponentType<FxSheetsProps> = lazy(() =>
  loadFxSheets().then((m) => ({ default: m.FxSheets })),
)

export function FxSheetsDoor(props: FxSheetsProps) {
  const [asked, setAsked] = useState(props.search.sheet !== undefined)
  if (!asked && props.search.sheet !== undefined) setAsked(true)
  if (!asked) return null
  return (
    <Suspense fallback={null}>
      <Sheets {...props} />
    </Suspense>
  )
}
