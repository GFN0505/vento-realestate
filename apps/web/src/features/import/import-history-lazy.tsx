import { type ComponentType, type LazyExoticComponent, lazy, Suspense } from 'react'

export type ImportHistoryProps = {
  projectId: string
  open: boolean
  onClose: () => void
  /** The kind's edit right on a writable project: Undo. */
  canUndo: boolean
}

export type HistoryLoader = {
  /** Fetch the sheet's chunk ahead of time (pointing at the menu entry). */
  preload: () => void
  /** Asked for already, so the sheet stays mounted to animate closed. */
  started: () => boolean
  Sheet: LazyExoticComponent<ComponentType<ImportHistoryProps>>
}

/**
 * An import kind's history sheet in its own chunk, loaded when someone opens it (or points at
 * the menu entry first). A failed load can be tried again.
 */
export function importHistoryLoader(
  load: () => Promise<ComponentType<ImportHistoryProps>>,
): HistoryLoader {
  let promise: Promise<ComponentType<ImportHistoryProps>> | null = null
  function once() {
    promise ??= load().catch((error: unknown) => {
      promise = null
      throw error
    })
    return promise
  }
  return {
    preload: () => void once().catch(() => {}),
    started: () => promise !== null,
    Sheet: lazy(() => once().then((component) => ({ default: component }))),
  }
}

export function LazyImportHistory({
  loader,
  ...props
}: ImportHistoryProps & { loader: HistoryLoader }) {
  if (!props.open && !loader.started()) return null
  const { Sheet } = loader
  return (
    <Suspense fallback={null}>
      <Sheet {...props} />
    </Suspense>
  )
}
