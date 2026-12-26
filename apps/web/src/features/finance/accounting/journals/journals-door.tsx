import { PageSkeleton } from '@vento/ui/shell/page-skeleton'
import { type ComponentType, lazy, Suspense } from 'react'
import { journalsRoute } from './journals-route'

/*
 * Journals' route chunk is this door and the loader. The list and the entry each come in their
 * own chunk (plan §7 budgets: list ≤ 30 KB, entry ≤ 20 KB); both downloads start the moment this
 * one runs, beside the loader's requests, so opening a row never waits on a chunk.
 */

/** A failed download (offline) is forgotten, so the next visit tries again. */
function door<T>(importer: () => Promise<T>) {
  let chunk: Promise<T> | null = null
  const load = () => {
    chunk ??= importer().catch((error: unknown) => {
      chunk = null
      throw error
    })
    return chunk
  }
  void load().catch(() => {})
  return load
}

const loadList = door(() => import('./journals-list-route'))
const loadEntry = door(() => import('./entry/entry-route'))

const List: ComponentType = lazy(() => loadList().then((m) => ({ default: m.JournalsListRoute })))
const Entry: ComponentType = lazy(() => loadEntry().then((m) => ({ default: m.EntryRoute })))

export function JournalsRoute() {
  const { entryId } = journalsRoute.useParams()
  return <Suspense fallback={<PageSkeleton />}>{entryId ? <Entry /> : <List />}</Suspense>
}
