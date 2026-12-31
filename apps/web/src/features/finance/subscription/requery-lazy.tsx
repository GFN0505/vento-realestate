import type { SubscriptionDetail } from '@vento/shared'
import { lazy, Suspense } from 'react'

/* Check for a missed transfer comes in its own chunk, fetched on the way to its menu. */

let promise: Promise<typeof import('./requery-sheet')> | null = null
const load = () => {
  promise ??= import('./requery-sheet').catch((error: unknown) => {
    promise = null
    throw error
  })
  return promise
}

export const preloadRequery = () => void load().catch(() => {})

const Sheet = lazy(() => load().then((m) => ({ default: m.RequerySheet })))

export type RequerySheetProps = { open: boolean; s: SubscriptionDetail; onClose: () => void }

export function LazyRequerySheet(props: RequerySheetProps) {
  if (!props.open && promise === null) return null
  return (
    <Suspense fallback={null}>
      <Sheet {...props} />
    </Suspense>
  )
}
