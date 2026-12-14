import { bodyRowCount, type ImportDraft, stagedRows } from './import-draft'
import type { ImportFields } from './import-fields'

/** The five steps every import walks (board ImportWizard). Each kind's address lists them too. */
export type ImportStep = 'upload' | 'map' | 'preview' | 'import' | 'summary'

/** The step part of an import page's address: Upload is the bare address. */
export type StepPatch = { step?: Exclude<ImportStep, 'upload'> }

/** Where Back goes from each step: Preview goes to Map only while the file is still here. */
export function backFrom(step: ImportStep, draft: ImportDraft | null): StepPatch {
  if (step === 'import') return { step: 'preview' }
  if (step === 'preview') return { step: draft ? 'map' : undefined }
  return { step: undefined }
}

/** Next is off while sending, and until the step has what the next one needs. */
export function nextOff<F extends string>(a: {
  step: ImportStep
  fields: ImportFields<F>
  draft: ImportDraft<F> | null
  sending: boolean
  staged: boolean
  needsFix: number | undefined
}): boolean {
  if (a.sending) return true
  const count = a.draft ? bodyRowCount(a.draft) : 0
  if (a.step === 'upload') return !a.draft || count === 0 || count > a.fields.maxRows
  if (a.step === 'map') {
    return (
      !a.draft ||
      a.fields.mappingProblem(a.draft.mapping) !== null ||
      stagedRows(a.fields, a.draft).length === 0
    )
  }
  if (a.step === 'preview') return !a.staged || (a.needsFix ?? 1) > 0
  return false
}
