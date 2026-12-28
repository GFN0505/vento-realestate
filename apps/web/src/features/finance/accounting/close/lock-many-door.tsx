import { type ComponentType, lazy, Suspense, useState } from 'react'
import type { LockManySheetProps } from './lock-many-sheet'

/*
 * Lock many arrives in its own chunk, fetched once the address asks for it (or the header's Lock
 * is pointed at), so All companies stays light. Kept mounted after that, for the slide-out and the
 * reason typed.
 */

let chunk: Promise<typeof import('./lock-many-sheet')> | null = null
export function loadLockMany() {
  chunk ??= import('./lock-many-sheet').catch((error: unknown) => {
    // A failed download (offline) is forgotten, so the next try fetches again.
    chunk = null
    throw error
  })
  return chunk
}

const Sheet: ComponentType<LockManySheetProps> = lazy(() =>
  loadLockMany().then((m) => ({ default: m.LockManySheet })),
)

export function LockManyDoor(props: LockManySheetProps) {
  const [asked, setAsked] = useState(props.open)
  if (!asked && props.open) setAsked(true)
  if (!asked) return null
  return (
    <Suspense fallback={null}>
      <Sheet {...props} />
    </Suspense>
  )
}
