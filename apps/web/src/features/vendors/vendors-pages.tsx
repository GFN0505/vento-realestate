import { lazy, Suspense } from 'react'
import { PageSkeleton } from '@/components/shell/page-skeleton'

/*
 * The vendors route's own chunk is this door and the loader; the pages come in the next chunk.
 * Their download starts the moment this one runs (on hover, with the route's preload), beside
 * the loader's requests rather than before them. And Home's first load names only this small
 * chunk in its preload lists, not every chunk the pages use (plan §8, the 199.8 KB ceiling).
 */

let pages: Promise<typeof import('./vendors-pages-impl')> | null = null
/** A failed download (offline) is forgotten, so the next visit tries again. */
const load = () => {
  pages ??= import('./vendors-pages-impl').catch((error: unknown) => {
    pages = null
    throw error
  })
  return pages
}
void load().catch(() => {})

const Pages = lazy(() => load().then((m) => ({ default: m.VendorsPages })))

export function VendorsRoute() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Pages />
    </Suspense>
  )
}
