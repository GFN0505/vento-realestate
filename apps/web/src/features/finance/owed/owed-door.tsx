import { lazy, Suspense } from 'react'
import { PageSkeleton } from '@/components/shell/page-skeleton'

/*
 * Buyers who owe's route's own chunk is this door and the loader; the page comes in the next
 * chunk: its download starts the moment this one runs, beside the loader's request.
 */

let page: Promise<typeof import('./owed-page')> | null = null
/** A failed download (offline) is forgotten, so the next visit tries again. */
const load = () => {
  page ??= import('./owed-page').catch((error: unknown) => {
    page = null
    throw error
  })
  return page
}
void load().catch(() => {})

const Page = lazy(() => load().then((m) => ({ default: m.OwedPage })))

export function OwedRoute() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Page />
    </Suspense>
  )
}
