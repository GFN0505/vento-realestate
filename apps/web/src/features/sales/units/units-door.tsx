import { lazy, Suspense } from 'react'
import { PageSkeleton } from '@/components/shell/page-skeleton'

/*
 * The Units route's own chunk is this door and the loader; the page comes in the next chunk:
 * its download starts the moment this one runs, beside the loader's request.
 */

let page: Promise<typeof import('./units-page')> | null = null
const load = () => {
  page ??= import('./units-page').catch((error: unknown) => {
    page = null
    throw error
  })
  return page
}
void load().catch(() => {})

const Page = lazy(() => load().then((m) => ({ default: m.UnitsPage })))

export function UnitsRoute() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Page />
    </Suspense>
  )
}
