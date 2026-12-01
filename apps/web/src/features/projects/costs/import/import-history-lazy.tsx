import { lazy, Suspense } from 'react'

/* The import history sheet comes in its own chunk, when someone opens it. */

let promise: Promise<typeof import('./import-history-sheet')> | null = null

function load() {
  promise ??= import('./import-history-sheet').catch((error: unknown) => {
    promise = null
    throw error
  })
  return promise
}

export const preloadImportHistory = () => void load().catch(() => {})

const Sheet = lazy(() => load().then((m) => ({ default: m.ImportHistorySheet })))

export type ImportHistoryProps = {
  projectId: string
  open: boolean
  onClose: () => void
  /** projects.edit, the project writable: Undo. */
  canUndo: boolean
}

export function LazyImportHistory(props: ImportHistoryProps) {
  if (!props.open && promise === null) return null
  return (
    <Suspense fallback={null}>
      <Sheet {...props} />
    </Suspense>
  )
}
