import { type ComponentType, lazy, Suspense, useState } from 'react'
import type { RevaluationSheetsProps } from './revaluation-sheets'

/*
 * Post, Add rate and a run's inputs arrive in their own chunk, fetched once the address asks for
 * one (or something that opens one is hovered), so the page stays light. Kept mounted after that,
 * for the slide-out.
 */

let chunk: Promise<typeof import('./revaluation-sheets')> | null = null
export function loadRevaluationSheets() {
  chunk ??= import('./revaluation-sheets').catch((error: unknown) => {
    // A failed download (offline) is forgotten, so the next try fetches again.
    chunk = null
    throw error
  })
  return chunk
}

const Sheets: ComponentType<RevaluationSheetsProps> = lazy(() =>
  loadRevaluationSheets().then((m) => ({ default: m.RevaluationSheets })),
)

export function RevaluationSheetsDoor(props: RevaluationSheetsProps) {
  const [asked, setAsked] = useState(props.search.sheet !== undefined)
  if (!asked && props.search.sheet !== undefined) setAsked(true)
  if (!asked) return null
  return (
    <Suspense fallback={null}>
      <Sheets {...props} />
    </Suspense>
  )
}
