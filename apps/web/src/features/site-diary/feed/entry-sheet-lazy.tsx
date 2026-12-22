import { lazy, Suspense } from 'react'

/*
 * The entry's sheet comes in its own chunk (the edit form, the hide dialog), fetched when someone
 * heads for an entry, never with the feed.
 */

let promise: Promise<typeof import('./entry-sheet')> | null = null

function load() {
  promise ??= import('./entry-sheet').catch((error: unknown) => {
    promise = null
    throw error
  })
  return promise
}

export function preloadEntrySheet(): void {
  load().catch(() => {})
}

const Sheet = lazy(() => load().then((m) => ({ default: m.EntrySheet })))

export type EntrySheetProps = {
  /** The entry shown; undefined closes the sheet. */
  entryId: string | undefined
  onClose: () => void
  /** On the Site diary page the entry names its project, with a link to it. */
  showProject: boolean
  /** projects.edit, where the project isn't read-only (the issue's Resolve). */
  canResolve: boolean
}

export function LazyEntrySheet(props: EntrySheetProps) {
  if (!props.entryId && promise === null) return null
  return (
    <Suspense fallback={null}>
      <Sheet {...props} />
    </Suspense>
  )
}
