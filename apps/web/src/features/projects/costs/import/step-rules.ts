import { MAX_IMPORT_ROWS, mappingProblem } from '@vento/shared'
import { bodyRowCount, type Draft, stagedRows } from './import-draft'
import type { ImportSearch, ImportStep } from './import-search'

/** Where Back goes from each step: Preview goes to Map only while the file is still here. */
export function backFrom(step: ImportStep, draft: Draft | null): ImportSearch {
  if (step === 'import') return { step: 'preview' }
  if (step === 'preview') return { step: draft ? 'map' : undefined }
  return { step: undefined }
}

/** Next is off while sending, and until the step has what the next one needs. */
export function nextOff(a: {
  step: ImportStep
  draft: Draft | null
  sending: boolean
  staged: boolean
  needsFix: number | undefined
}): boolean {
  if (a.sending) return true
  const count = a.draft ? bodyRowCount(a.draft) : 0
  if (a.step === 'upload') return !a.draft || count === 0 || count > MAX_IMPORT_ROWS
  if (a.step === 'map') {
    return !a.draft || mappingProblem(a.draft.mapping) !== null || stagedRows(a.draft).length === 0
  }
  if (a.step === 'preview') return !a.staged || (a.needsFix ?? 1) > 0
  return false
}
