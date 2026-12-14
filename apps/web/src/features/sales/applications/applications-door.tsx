import { lazy, Suspense } from 'react'
import { PageSkeleton } from '@/components/shell/page-skeleton'

/*
 * The Applications route's own chunk is this door and the loader; the pages come in the next
 * chunk, whose download starts the moment this one runs, beside the loader's request.
 */

let pages: Promise<typeof import('./applications-pages')> | null = null
/** A failed download (offline) is forgotten, so the next visit tries again. */
const load = () => {
  pages ??= import('./applications-pages').catch((error: unknown) => {
    pages = null
    throw error
  })
  return pages
}
void load().catch(() => {})

const Pages = lazy(() => load().then((m) => ({ default: m.ApplicationsPages })))

export function ApplicationsRoute() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Pages />
    </Suspense>
  )
}
