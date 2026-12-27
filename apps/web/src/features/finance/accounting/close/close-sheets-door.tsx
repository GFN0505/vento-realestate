import { type ComponentType, lazy, Suspense, useState } from 'react'
import type { CloseSheetsProps } from './close-sheets'

/*
 * Lock and Reopen arrive in their own chunk, fetched once the address asks for one, so the page
 * stays light. Kept mounted after that, for the slide-out and what was typed.
 */

let chunk: Promise<typeof import('./close-sheets')> | null = null
export function loadCloseSheets() {
  chunk ??= import('./close-sheets').catch((error: unknown) => {
    // A failed download (offline) is forgotten, so the next try fetches again.
    chunk = null
    throw error
  })
  return chunk
}

const Sheets: ComponentType<CloseSheetsProps> = lazy(() =>
  loadCloseSheets().then((m) => ({ default: m.CloseSheets })),
)

export function CloseSheetsDoor(props: CloseSheetsProps) {
  const [asked, setAsked] = useState(props.sheet !== undefined)
  if (!asked && props.sheet !== undefined) setAsked(true)
  if (!asked) return null
  return (
    <Suspense fallback={null}>
      <Sheets {...props} />
    </Suspense>
  )
}
