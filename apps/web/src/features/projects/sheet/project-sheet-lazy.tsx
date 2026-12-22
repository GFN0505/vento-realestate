import type { ProjectDetail } from '@vento/shared'
import { lazy, Suspense } from 'react'
import type { StartingParcel } from './starting-parcel'

/*
 * New / Edit project lives in its own chunk (zod, decimal.js, the LGA list), downloaded when
 * someone heads for New project or Edit, never with the list or the project page.
 */

let sheetPromise: Promise<typeof import('./project-sheet')> | null = null

/** A failed download (offline) is forgotten, so the next attempt refetches. */
function loadProjectSheet() {
  sheetPromise ??= import('./project-sheet').catch((error: unknown) => {
    sheetPromise = null
    throw error
  })
  return sheetPromise
}

/** Starts the download on hover or focus of New project or Edit project. */
export function preloadProjectSheet(): void {
  loadProjectSheet().catch(() => {
    // Offline: opening the sheet tries again.
  })
}

const Sheet = lazy(() => loadProjectSheet().then((m) => ({ default: m.ProjectSheet })))

export type ProjectSheetProps = {
  open: boolean
  /** null: New project. A project: Edit project (its latest detail). */
  project: ProjectDetail | null
  /** New project from a parcel's page: that parcel pre-chosen, its location filled in. */
  parcel?: StartingParcel
  onClose: () => void
  /** After a save; New opens the new project. */
  onSaved?: (project: ProjectDetail) => void
}

/** Mounts nothing until first opened, then stays mounted so it can slide out. */
export function LazyProjectSheet(props: ProjectSheetProps) {
  if (!props.open && sheetPromise === null) return null
  return (
    <Suspense fallback={null}>
      <Sheet {...props} />
    </Suspense>
  )
}
