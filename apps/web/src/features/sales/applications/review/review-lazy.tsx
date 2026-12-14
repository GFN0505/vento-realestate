import { lazy, Suspense } from 'react'
import type { ApplicationsSheet } from '../applications-search'
import type { useLinkActions } from '../use-link-actions'
import { ReviewSkeleton } from './review-header-skeleton'

/*
 * The application review comes in its own chunk, fetched when a review opens (or a row, Home's
 * Review or ⌘K is hovered), never with the list.
 */

let promise: Promise<typeof import('./review-page')> | null = null
const load = () => {
  promise ??= import('./review-page').catch((error: unknown) => {
    promise = null
    throw error
  })
  return promise
}

export const preloadReview = () => void load().catch(() => {})

const Page = lazy(() => load().then((m) => ({ default: m.ApplicationReviewPage })))

type Props = {
  id: string
  sheet: ApplicationsSheet | undefined
  links: ReturnType<typeof useLinkActions>
}

export function LazyReview(props: Props) {
  return (
    <Suspense fallback={<ReviewSkeleton />}>
      <Page {...props} />
    </Suspense>
  )
}
