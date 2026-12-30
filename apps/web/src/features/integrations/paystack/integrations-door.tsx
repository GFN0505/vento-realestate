import { PageSkeleton } from '@vento/ui/shell/page-skeleton'
import { lazy, Suspense } from 'react'

/*
 * The Integrations route's own chunk is this door and the loader; the page comes in the next
 * chunk, whose download starts the moment this one runs, beside the loader's request.
 */

let page: Promise<typeof import('./integrations-page')> | null = null
/** A failed download (offline) is forgotten, so the next visit tries again. */
const load = () => {
  page ??= import('./integrations-page').catch((error: unknown) => {
    page = null
    throw error
  })
  return page
}
void load().catch(() => {})

const Page = lazy(() => load().then((m) => ({ default: m.IntegrationsPage })))

export function IntegrationsRoute() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Page />
    </Suspense>
  )
}
