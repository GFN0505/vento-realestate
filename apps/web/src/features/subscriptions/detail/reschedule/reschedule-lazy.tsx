import type { SubscriptionDetail } from '@vento/shared'
import { lazy, Suspense } from 'react'

/* The reschedule sheet comes in its own chunk, fetched on the way to the ⋯ menu's items. */

let promise: Promise<typeof import('./reschedule-sheet')> | null = null
const load = () => {
  promise ??= import('./reschedule-sheet').catch((error: unknown) => {
    promise = null
    throw error
  })
  return promise
}

export const preloadRescheduleSheet = () => void load().catch(() => {})

const Sheet = lazy(() => load().then((m) => ({ default: m.RescheduleSheet })))

export type RescheduleSheetProps = {
  open: boolean
  s: SubscriptionDetail
  /** **Ask again**: the expired request whose inputs fill the sheet. */
  again: string | undefined
  onClose: () => void
  /** The `again` request can't be used (not this sale's, still waiting): drop it, start afresh. */
  onAgainGone: () => void
}

export function LazyRescheduleSheet(props: RescheduleSheetProps) {
  if (!props.open && promise === null) return null
  return (
    <Suspense fallback={null}>
      <Sheet {...props} />
    </Suspense>
  )
}
