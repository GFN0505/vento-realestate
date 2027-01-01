import { PageSkeleton } from '@vento/ui/shell/page-skeleton'
import { lazy, Suspense } from 'react'

/*
 * The statement routes' chunks are these doors and the loaders; each page comes in the next
 * chunk, whose download starts the moment the door runs, beside the loader's request. A failed
 * download (offline) is forgotten, so the next visit tries again.
 */

function door<T>(load: () => Promise<T>) {
  let chunk: Promise<T> | null = null
  return () => {
    chunk ??= load().catch((error: unknown) => {
      chunk = null
      throw error
    })
    return chunk
  }
}

const importPage = door(() => import('./statement-import-page'))
const statementPage = door(() => import('./statement-page'))

const ImportPage = lazy(() => importPage().then((m) => ({ default: m.StatementImportPage })))
const MatchingPage = lazy(() => statementPage().then((m) => ({ default: m.StatementPage })))

/** On the way to a statement (hover, focus): its page is ready by the time it opens. */
export const preloadStatementPage = () => void statementPage().catch(() => {})

export function StatementImportRoute() {
  void importPage().catch(() => {})
  return (
    <Suspense fallback={<PageSkeleton />}>
      <ImportPage />
    </Suspense>
  )
}

export function StatementRoute() {
  preloadStatementPage()
  return (
    <Suspense fallback={<PageSkeleton />}>
      <MatchingPage />
    </Suspense>
  )
}
