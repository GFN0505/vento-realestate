import { lazy, Suspense } from 'react'
import { PageSkeleton } from '@/components/shell/page-skeleton'

/*
 * The Purchase orders route's own chunk is this door and the loader; the page comes in the next
 * chunk (as the vendors and PO routes do): its download starts the moment this one runs, beside
 * the loader's request, and Home's first load names only this small chunk in its preload lists.
 */

let page: Promise<typeof import('./pos-list-page')> | null = null
/** A failed download (offline) is forgotten, so the next visit tries again. */
const load = () => {
  page ??= import('./pos-list-page').catch((error: unknown) => {
    page = null
    throw error
  })
  return page
}
void load().catch(() => {})

const Page = lazy(() => load().then((m) => ({ default: m.PosListPage })))

export function PosListRoute() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Page />
    </Suspense>
  )
}
