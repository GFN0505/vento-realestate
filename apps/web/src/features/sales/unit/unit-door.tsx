import { PageSkeleton } from '@vento/ui/shell/page-skeleton'
import { lazy, Suspense } from 'react'

/* The unit page's route chunk is this door and the loader; the page follows in its own chunk. */

let page: Promise<typeof import('./unit-page')> | null = null
const load = () => {
  page ??= import('./unit-page').catch((error: unknown) => {
    page = null
    throw error
  })
  return page
}
void load().catch(() => {})

const Page = lazy(() => load().then((m) => ({ default: m.UnitPage })))

export function UnitRoute() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Page />
    </Suspense>
  )
}
