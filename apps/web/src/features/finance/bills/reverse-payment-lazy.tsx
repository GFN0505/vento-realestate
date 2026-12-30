import { lazy, Suspense } from 'react'
import type { ReversePaymentProps } from './reverse-payment-sheet'

/* Reverse payment comes in its own chunk, fetched the first time it opens. */

let loaded = false
const ReversePaymentSheet = lazy(() =>
  import('./reverse-payment-sheet').then((m) => {
    loaded = true
    return { default: m.ReversePaymentSheet }
  }),
)

export function LazyReversePayment(props: ReversePaymentProps) {
  if (!props.open && !loaded) return null
  return (
    <Suspense fallback={null}>
      <ReversePaymentSheet {...props} />
    </Suspense>
  )
}
