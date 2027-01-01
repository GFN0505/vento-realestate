import { PageSkeleton } from '@vento/ui/shell/page-skeleton'
import { lazy, Suspense } from 'react'

/*
 * Transfers to check's route chunk is this door and the loader; the page comes in the next
 * chunk, whose download starts the moment this one runs, beside the loader's request.
 */

let page: Promise<typeof import('./transfers-page')> | null = null
/** A failed download (offline) is forgotten, so the next visit tries again. */
const load = () => {
  page ??= import('./transfers-page').catch((error: unknown) => {
    page = null
    throw error
  })
  return page
}
void load().catch(() => {})

const Page = lazy(() => load().then((m) => ({ default: m.TransfersPage })))

export function TransfersRoute() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Page />
    </Suspense>
  )
}
