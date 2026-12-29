import { lazy, Suspense } from 'react'
import type { VoidBillProps } from './void-bill-sheet'

/* Void bill comes in its own chunk, fetched the first time it opens. */

let loaded = false
const VoidBillSheet = lazy(() =>
  import('./void-bill-sheet').then((m) => {
    loaded = true
    return { default: m.VoidBillSheet }
  }),
)

export function LazyVoidBill(props: VoidBillProps) {
  if (!props.open && !loaded) return null
  return (
    <Suspense fallback={null}>
      <VoidBillSheet {...props} />
    </Suspense>
  )
}
