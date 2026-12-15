import { lazy, Suspense } from 'react'
import type { SendReminderSheetProps } from './send-reminder-sheet'

/*
 * Send reminder comes in its own chunk (the preview and the send), downloaded when someone heads for the button.
 */

let sheetPromise: Promise<typeof import('./send-reminder-sheet')> | null = null

/** A failed download (offline) is forgotten, so the next attempt refetches. */
function loadSheet() {
  sheetPromise ??= import('./send-reminder-sheet').catch((error: unknown) => {
    sheetPromise = null
    throw error
  })
  return sheetPromise
}

/** Starts the download on hover or focus of the button that opens it. */
export function preloadSendReminder(): void {
  loadSheet().catch(() => {
    // Offline: opening the sheet tries again.
  })
}

const Sheet = lazy(() => loadSheet().then((m) => ({ default: m.SendReminderSheet })))

/** Mounts nothing until first opened, then stays mounted so it can slide out. */
export function LazySendReminderSheet(props: SendReminderSheetProps) {
  if (!props.open && sheetPromise === null) return null
  return (
    <Suspense fallback={null}>
      <Sheet {...props} />
    </Suspense>
  )
}
