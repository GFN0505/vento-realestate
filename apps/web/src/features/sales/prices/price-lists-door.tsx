import { lazy, Suspense } from 'react'
import { PageSkeleton } from '@/components/shell/page-skeleton'

/* The Price lists route's chunk is this door and the loader; the page follows in its own chunk. */

let page: Promise<typeof import('./price-lists-page')> | null = null
const load = () => {
  page ??= import('./price-lists-page').catch((error: unknown) => {
    page = null
    throw error
  })
  return page
}
void load().catch(() => {})

const Page = lazy(() => load().then((m) => ({ default: m.PriceListsPage })))

export function PriceListsRoute() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Page />
    </Suspense>
  )
}
