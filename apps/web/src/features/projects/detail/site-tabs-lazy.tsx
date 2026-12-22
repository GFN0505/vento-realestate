import { lazy, Suspense } from 'react'
import { FeedSkeleton } from '@/features/site-diary/feed/feed-skeleton'
import type { SiteTabProps } from './site-tabs'

let promise: Promise<typeof import('./site-tabs')> | null = null

function load() {
  promise ??= import('./site-tabs').catch((error: unknown) => {
    promise = null
    throw error
  })
  return promise
}

/** On hover or focus of the Site diary and Issues tabs. */
export function preloadSiteTabs(): void {
  load().catch(() => {})
}

const Tabs = lazy(() => load().then((m) => ({ default: m.SiteTabs })))

/** Site diary and Issues: their code (feed, list, sheets) arrives when one is opened. */
export function LazySiteTabs(props: SiteTabProps) {
  return (
    <Suspense fallback={<FeedSkeleton />}>
      <Tabs {...props} />
    </Suspense>
  )
}
