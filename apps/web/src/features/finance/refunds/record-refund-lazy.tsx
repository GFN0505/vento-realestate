import type { RefundSummary } from '@vento/shared'
import { lazy, Suspense } from 'react'

/* Record refund payment comes in its own chunk, fetched on the way to its button. */

let promise: Promise<typeof import('./record-refund-sheet')> | null = null
const load = () => {
  promise ??= import('./record-refund-sheet').catch((error: unknown) => {
    promise = null
    throw error
  })
  return promise
}

export const preloadRecordRefund = () => void load().catch(() => {})

const Sheet = lazy(() => load().then((m) => ({ default: m.RecordRefundSheet })))

export type RecordRefundProps = {
  open: boolean
  refund: RefundSummary
  sale: {
    subscriptionId: string
    /** "Femi Adebayo · SUB-0098 · Lekki Pearl C-12". */
    line: string
    entityId: string
    entityName: string
    /** The day the sale ended: a payment can't be dated before it. */
    endedOn: string | null
  }
  onClose: () => void
}

export function LazyRecordRefund(props: RecordRefundProps) {
  if (!props.open && promise === null) return null
  return (
    <Suspense fallback={null}>
      <Sheet {...props} />
    </Suspense>
  )
}
