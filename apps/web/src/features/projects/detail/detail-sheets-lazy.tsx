import type { ProjectDetail } from '@vento/shared'
import { lazy, Suspense } from 'react'
import type { ProjectSheet } from './project-search'

/*
 * Update progress, Milestone, Edit phases and Link parcel come in one chunk (zod, the upload
 * code), downloaded when someone heads for one of them, never with the page.
 */

let promise: Promise<typeof import('./detail-sheets')> | null = null

function load() {
  promise ??= import('./detail-sheets').catch((error: unknown) => {
    promise = null
    throw error
  })
  return promise
}

export function preloadDetailSheets(): void {
  load().catch(() => {})
}

const Sheets = lazy(() => load().then((m) => ({ default: m.DetailSheets })))

export type DetailSheetsProps = {
  project: ProjectDetail
  sheet: Exclude<ProjectSheet, 'edit'> | undefined
  milestoneId: string | undefined
  onClose: () => void
}

export function LazyDetailSheets(props: DetailSheetsProps) {
  if (!props.sheet && promise === null) return null
  return (
    <Suspense fallback={null}>
      <Sheets {...props} />
    </Suspense>
  )
}
