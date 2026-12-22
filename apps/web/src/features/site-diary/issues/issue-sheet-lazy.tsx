import { lazy, Suspense } from 'react'

/*
 * The issue's sheet comes in its own chunk, fetched when someone heads for an issue, never with
 * the list.
 */

let promise: Promise<typeof import('./issue-sheet')> | null = null

function load() {
  promise ??= import('./issue-sheet').catch((error: unknown) => {
    promise = null
    throw error
  })
  return promise
}

export function preloadIssueSheet(): void {
  load().catch(() => {})
}

const Sheet = lazy(() => load().then((m) => ({ default: m.IssueSheet })))

export type IssueSheetProps = {
  /** The issue shown; undefined closes the sheet. */
  issueId: string | undefined
  onClose: () => void
  /** The issue's entry, over the feed. */
  onOpenEntry: (entryId: string) => void
  /** projects.edit, where the project isn't read-only (Resolve). */
  canResolve: boolean
}

export function LazyIssueSheet(props: IssueSheetProps) {
  if (!props.issueId && promise === null) return null
  return (
    <Suspense fallback={null}>
      <Sheet {...props} />
    </Suspense>
  )
}
