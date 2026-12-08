import { lazy, Suspense } from 'react'
import { PageSkeleton } from '@/components/shell/page-skeleton'

/*
 * The contacts route's own chunk is this door and the loader; the pages come in the next chunk.
 * Their download starts the moment this one runs (on hover, with the route's preload), beside
 * the loader's requests rather than before them, and Home's first load names only this small
 * chunk in its preload lists (Sales slice 2 plan §8, the 199.8 KB ceiling).
 */

let pages: Promise<typeof import('./contacts-pages-impl')> | null = null
/** A failed download (offline) is forgotten, so the next visit tries again. */
const load = () => {
  pages ??= import('./contacts-pages-impl').catch((error: unknown) => {
    pages = null
    throw error
  })
  return pages
}
void load().catch(() => {})

const Pages = lazy(() => load().then((m) => ({ default: m.ContactsPages })))

export function ContactsRoute() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Pages />
    </Suspense>
  )
}
