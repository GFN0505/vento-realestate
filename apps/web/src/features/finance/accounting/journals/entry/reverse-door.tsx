import type { EntryDetail } from '@vento/shared'
import { type ComponentType, lazy, Suspense } from 'react'
import type { ReverseSheetProps } from './reverse-sheet'

/*
 * Reverse journal arrives in its own chunk, fetched the moment ⋯ is pointed at or focused, so
 * the entry page itself stays light. Mounted once the address asks for it, and kept for the
 * slide-out and what was typed.
 */

let chunk: Promise<typeof import('./reverse-sheet')> | null = null
export function loadReverseSheet() {
  chunk ??= import('./reverse-sheet').catch((error: unknown) => {
    // A failed download (offline) is forgotten, so the next try fetches again.
    chunk = null
    throw error
  })
  return chunk
}

const Sheet: ComponentType<ReverseSheetProps> = lazy(() =>
  loadReverseSheet().then((m) => ({ default: m.ReverseSheet })),
)

export function ReverseDoor(props: { e: EntryDetail } & Omit<ReverseSheetProps, 'e'>) {
  return (
    <Suspense fallback={null}>
      <Sheet {...props} />
    </Suspense>
  )
}
