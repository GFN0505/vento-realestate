import { lazy, Suspense } from 'react'

/* The New subscription flow comes in its own chunk, fetched on the way to its button. */

let promise: Promise<typeof import('./new-subscription-sheet')> | null = null
const load = () => {
  promise ??= import('./new-subscription-sheet').catch((error: unknown) => {
    promise = null
    throw error
  })
  return promise
}

export const preloadNewSubscription = () => void load().catch(() => {})

const Sheet = lazy(() => load().then((m) => ({ default: m.NewSubscriptionSheet })))

export type NewSubscriptionProps = {
  open: boolean
  unitId: string | undefined
  buyerId: string | undefined
  /** The plan to start on, if the project still offers it. */
  planId?: string
  /** The shell's project: unit search starts there. */
  projectId?: string
  onPick: (patch: { unit?: string; buyer?: string }) => void
  onClose: () => void
}

export function LazyNewSubscription(props: NewSubscriptionProps) {
  if (!props.open && promise === null) return null
  return (
    <Suspense fallback={null}>
      <Sheet {...props} />
    </Suspense>
  )
}
