import { lazy, Suspense } from 'react'
import type { RemitSheetProps } from './remit-sheet'

/* Record remittance comes in its own chunk, fetched on the way to its button (hover or focus). */

let promise: Promise<typeof import('./remit-sheet')> | null = null
const load = () => {
  promise ??= import('./remit-sheet').catch((error: unknown) => {
    promise = null
    throw error
  })
  return promise
}

export const preloadRemit = () => void load().catch(() => {})

const Sheet = lazy(() => load().then((m) => ({ default: m.RemitSheet })))

export function LazyRemit(props: RemitSheetProps) {
  if (!props.open && promise === null) return null
  return (
    <Suspense fallback={null}>
      <Sheet {...props} />
    </Suspense>
  )
}
