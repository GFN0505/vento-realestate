import type { BoqPendingChange, ProjectDetail } from '@vento/shared'
import { lazy, Suspense } from 'react'

/*
 * The BoQ item sheet comes in its own chunk, fetched when someone heads for Add item or a row,
 * never with the table.
 */

let promise: Promise<typeof import('./item-sheet')> | null = null

function load() {
  promise ??= import('./item-sheet').catch((error: unknown) => {
    promise = null
    throw error
  })
  return promise
}

export function preloadItemSheet(): void {
  load().catch(() => {})
}

const Sheet = lazy(() => load().then((m) => ({ default: m.ItemSheet })))

export type ItemSheetProps = {
  project: ProjectDetail
  /** An item's id, `new` for Add item; undefined closes the sheet. */
  item: string | undefined
  /** The phase chip that's on: Add item starts there. */
  defaultPhaseId: string | undefined
  /** projects.edit: Save and Remove on an existing item. */
  canEdit: boolean
  /** The project's BoQ changes waiting for approval: an item with one can't change meanwhile. */
  pending?: readonly BoqPendingChange[]
  onClose: () => void
}

export function LazyItemSheet(props: ItemSheetProps) {
  if (!props.item && promise === null) return null
  return (
    <Suspense fallback={null}>
      <Sheet {...props} />
    </Suspense>
  )
}
