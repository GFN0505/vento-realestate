import { lazy, Suspense } from 'react'
import { PageSkeleton } from '@/components/shell/page-skeleton'

/*
 * The Receipts route's own chunk is this door and the loader; the pages come in the next
 * chunk, whose download starts the moment this one runs, beside the loader's request.
 */

let pages: Promise<typeof import('./receipts-pages')> | null = null
/** A failed download (offline) is forgotten, so the next visit tries again. */
const load = () => {
  pages ??= import('./receipts-pages').catch((error: unknown) => {
    pages = null
    throw error
  })
  return pages
}
void load().catch(() => {})

const Pages = lazy(() => load().then((m) => ({ default: m.ReceiptsPages })))

export function ReceiptsRoute() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Pages />
    </Suspense>
  )
}
