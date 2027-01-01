import { lazy, Suspense } from 'react'
import type { PaidTwiceSheetProps } from './paid-twice-sheet'

/* Paid twice? comes in its own chunk, fetched only when it opens. */

let promise: Promise<typeof import('./paid-twice-sheet')> | null = null
const load = () => {
  promise ??= import('./paid-twice-sheet').catch((error: unknown) => {
    promise = null
    throw error
  })
  return promise
}

const Sheet = lazy(() => load().then((m) => ({ default: m.PaidTwiceSheet })))

export function LazyPaidTwiceSheet(props: PaidTwiceSheetProps) {
  if (!props.open && promise === null) return null
  return (
    <Suspense fallback={null}>
      <Sheet {...props} />
    </Suspense>
  )
}
