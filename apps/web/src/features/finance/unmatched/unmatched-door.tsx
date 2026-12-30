import { PageSkeleton } from '@vento/ui/shell/page-skeleton'
import { lazy, Suspense } from 'react'

/*
 * Unmatched money in's route chunk is this door and the loader; the page comes in the next
 * chunk, whose download starts the moment this one runs, beside the loader's request.
 */

let page: Promise<typeof import('./unmatched-page')> | null = null
/** A failed download (offline) is forgotten, so the next visit tries again. */
const load = () => {
  page ??= import('./unmatched-page').catch((error: unknown) => {
    page = null
    throw error
  })
  return page
}
void load().catch(() => {})

const Page = lazy(() => load().then((m) => ({ default: m.UnmatchedPage })))

export function UnmatchedRoute() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Page />
    </Suspense>
  )
}
