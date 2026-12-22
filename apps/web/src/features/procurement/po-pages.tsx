import { lazy, Suspense } from 'react'
import { PageSkeleton } from '@/components/shell/page-skeleton'

/*
 * The PO route's own chunk is this door and the loader; the pages come in the next chunk (as the
 * vendors route does): their download starts the moment this one runs, beside the loader's
 * request, and Home's first load names only this small chunk in its preload lists.
 */

let pages: Promise<typeof import('./po-pages-impl')> | null = null
/** A failed download (offline) is forgotten, so the next visit tries again. */
const load = () => {
  pages ??= import('./po-pages-impl').catch((error: unknown) => {
    pages = null
    throw error
  })
  return pages
}
void load().catch(() => {})

const Pages = lazy(() => load().then((m) => ({ default: m.PoPages })))

export function PoRoute() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Pages />
    </Suspense>
  )
}
