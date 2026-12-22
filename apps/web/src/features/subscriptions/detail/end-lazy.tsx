import type { EndKind, SubscriptionDetail } from '@vento/shared'
import { lazy, Suspense } from 'react'

/* The end sheet comes in its own chunk, fetched on the way to the ⋯ menu's items. */

let promise: Promise<typeof import('./end-sheet')> | null = null
const load = () => {
  promise ??= import('./end-sheet').catch((error: unknown) => {
    promise = null
    throw error
  })
  return promise
}

export const preloadEndSheet = () => void load().catch(() => {})

const Sheet = lazy(() => load().then((m) => ({ default: m.EndSubscriptionSheet })))

export type EndSheetProps = {
  open: boolean
  s: SubscriptionDetail
  kind: EndKind
  onClose: () => void
}

export function LazyEndSheet(props: EndSheetProps) {
  if (!props.open && promise === null) return null
  return (
    <Suspense fallback={null}>
      <Sheet {...props} />
    </Suspense>
  )
}
