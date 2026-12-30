import type { Bill } from '@vento/shared'
import { lazy, Suspense } from 'react'

/* Record payment comes in its own chunk, fetched on the way to its button (hover or focus). */

let promise: Promise<typeof import('./pay-bill-sheet')> | null = null
const load = () => {
  promise ??= import('./pay-bill-sheet').catch((error: unknown) => {
    promise = null
    throw error
  })
  return promise
}

export const preloadPayBill = () => void load().catch(() => {})

const Sheet = lazy(() => load().then((m) => ({ default: m.PayBillSheet })))

export type PayBillProps = { open: boolean; bill: Bill; onClose: () => void }

export function LazyPayBill(props: PayBillProps) {
  if (!props.open && promise === null) return null
  return (
    <Suspense fallback={null}>
      <Sheet {...props} />
    </Suspense>
  )
}
