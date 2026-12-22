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
    /** "SUB-0098", for "Pick 20 Dec 2026 or later: SUB-0098 ended then." */
    number: string
    /** The first day a payment may be dated (refund-from.ts); null on a live sale. */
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
