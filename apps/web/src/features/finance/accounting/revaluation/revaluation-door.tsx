import { PageSkeleton } from '@vento/ui/shell/page-skeleton'
import { lazy, Suspense } from 'react'

/*
 * Revaluation's route chunk is this door and the loader; the page comes in the next chunk, its
 * download started the moment this one runs, beside the loader's requests.
 */

let page: Promise<typeof import('./revaluation-main')> | null = null
/** A failed download (offline) is forgotten, so the next visit tries again. */
const load = () => {
  page ??= import('./revaluation-main').catch((error: unknown) => {
    page = null
    throw error
  })
  return page
}
void load().catch(() => {})

const Page = lazy(() => load().then((m) => ({ default: m.RevaluationMain })))

export function RevaluationRoute() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Page />
    </Suspense>
  )
}
