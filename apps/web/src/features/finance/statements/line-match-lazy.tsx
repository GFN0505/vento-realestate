import { Skeleton } from '@vento/ui/ui/skeleton'
import { lazy, Suspense } from 'react'
import type { LineMatchProps } from './line-match'

/*
 * The line's match panel (with Record receipt's picker and allocation preview) comes in its own
 * chunk (plan §7 budgets), fetched on the way to a line. A failed download (offline) is
 * forgotten, so the next line tries again.
 */

let chunk: Promise<typeof import('./line-match')> | null = null
const load = () => {
  chunk ??= import('./line-match').catch((error: unknown) => {
    chunk = null
    throw error
  })
  return chunk
}

/** On the way to a line (hover, focus, touch): the panel is ready by the time it opens. */
export const preloadLineMatch = () => void load().catch(() => {})

const Area = lazy(() => load().then((m) => ({ default: m.LineMatchArea })))

export function LazyLineMatch(props: LineMatchProps) {
  return (
    <Suspense fallback={<Skeleton aria-hidden className="h-24 w-full rounded-[10px]" />}>
      <Area {...props} />
    </Suspense>
  )
}
