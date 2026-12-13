import { lazy, Suspense } from 'react'

/* Record receipt comes in its own chunk, fetched on the way to its button. */

let promise: Promise<typeof import('./record-receipt-sheet')> | null = null
const load = () => {
  promise ??= import('./record-receipt-sheet').catch((error: unknown) => {
    promise = null
    throw error
  })
  return promise
}

export const preloadRecordReceipt = () => void load().catch(() => {})

const Sheet = lazy(() => load().then((m) => ({ default: m.RecordReceiptSheet })))

export type RecordReceiptProps = {
  open: boolean
  /** The subscription, or undefined to pick one (⌘K). */
  subscriptionId: string | undefined
  /** ⌘K's picker: the subscription chosen (or undefined to choose again). */
  onPick?: (subscriptionId: string | undefined) => void
  onClose: () => void
}

export function LazyRecordReceipt(props: RecordReceiptProps) {
  if (!props.open && promise === null) return null
  return (
    <Suspense fallback={null}>
      <Sheet {...props} />
    </Suspense>
  )
}
