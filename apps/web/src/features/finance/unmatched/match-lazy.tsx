import { lazy, Suspense } from 'react'
import type { MatchAreaProps } from './match-panel'

/*
 * The match panel (with Record receipt's picker and preview) comes in its own chunk, fetched the
 * first time a payment that can be matched opens. A failed download (offline) is forgotten, so
 * the next payment tries again; meanwhile what Paystack said shows on its own.
 */

let chunk: Promise<typeof import('./match-panel')> | null = null
const load = () => {
  chunk ??= import('./match-panel').catch((error: unknown) => {
    chunk = null
    throw error
  })
  return chunk
}

/** On the way to a payment (hover, focus): the panel is ready by the time it opens. */
export const preloadMatch = () => void load().catch(() => {})

const Area = lazy(() => load().then((m) => ({ default: m.MatchArea })))

export function LazyMatchArea(props: MatchAreaProps) {
  return (
    <Suspense fallback={props.children}>
      <Area {...props} />
    </Suspense>
  )
}
