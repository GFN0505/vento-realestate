import { lazy, Suspense } from 'react'
import { PageSkeleton } from '@/components/shell/page-skeleton'

/*
 * The Overdue buyers route's own chunk is this door and the loader; the page comes in the next
 * chunk: its download starts the moment this one runs, beside the loader's request.
 */

let page: Promise<typeof import('./overdue-page')> | null = null
/** A failed download (offline) is forgotten, so the next visit tries again. */
const load = () => {
  page ??= import('./overdue-page').catch((error: unknown) => {
    page = null
    throw error
  })
  return page
}
void load().catch(() => {})

const Page = lazy(() => load().then((m) => ({ default: m.OverduePage })))

export function OverdueRoute() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Page />
    </Suspense>
  )
}
