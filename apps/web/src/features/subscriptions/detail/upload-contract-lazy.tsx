import { lazy, Suspense } from 'react'
import type { UploadContractSheetProps } from './upload-contract-sheet'

/*
 * Upload signed contract comes in its own chunk (the upload code and the file picker),
 * downloaded when someone heads for the button, never with the subscription itself.
 */

let sheetPromise: Promise<typeof import('./upload-contract-sheet')> | null = null

/** A failed download (offline) is forgotten, so the next attempt refetches. */
function loadSheet() {
  sheetPromise ??= import('./upload-contract-sheet').catch((error: unknown) => {
    sheetPromise = null
    throw error
  })
  return sheetPromise
}

/** Starts the download on hover or focus of Upload signed contract. */
export function preloadUploadContract(): void {
  loadSheet().catch(() => {
    // Offline: opening the sheet tries again.
  })
}

const Sheet = lazy(() => loadSheet().then((m) => ({ default: m.UploadContractSheet })))

/** Mounts nothing until first opened, then stays mounted so it can slide out. */
export function LazyUploadContractSheet(props: UploadContractSheetProps) {
  if (!props.open && sheetPromise === null) return null
  return (
    <Suspense fallback={null}>
      <Sheet {...props} />
    </Suspense>
  )
}
