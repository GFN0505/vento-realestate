import type { SendApplicationOutput } from '@vento/shared'
import { lazy, Suspense } from 'react'
import type { SendStart } from './send-values'

/*
 * The Send application form sheet comes in its own chunk, fetched when someone heads for
 * **Send application form** (hover, focus, press) or opens a link to it, never with the list.
 */

let promise: Promise<typeof import('./send-sheet')> | null = null
let loaded = false
const load = () => {
  promise ??= import('./send-sheet').catch((error: unknown) => {
    promise = null
    throw error
  })
  loaded = true
  return promise
}

export const preloadSendSheet = () => void load().catch(() => {})

const SendSheet = lazy(() => load().then((m) => ({ default: m.SendSheet })))

/** A link just made, and on **Send again** of an open link, the number it replaced. */
export type SendOutcome = SendApplicationOutput & { replaced?: string | null }

export type SendSheetProps = {
  open: boolean
  /** The shell's project and what the opening page named. */
  start: SendStart
  /** A link just made (here, or by **Send again** on a row): the sheet shows it. */
  result: SendOutcome | null
  onResult: (result: SendOutcome | null) => void
  onClose: () => void
}

export function LazySendSheet(props: SendSheetProps) {
  if (!props.open && !loaded) return null
  return (
    <Suspense fallback={null}>
      <SendSheet {...props} />
    </Suspense>
  )
}
