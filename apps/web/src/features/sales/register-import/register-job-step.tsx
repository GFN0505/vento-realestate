import type { ProjectDetail } from '@vento/shared'
import type { ImportStep } from '@/features/import/step-rules'
import { RegisterImportStep } from './register-import-step'
import { RegisterPreview } from './register-preview'
import type { RegisterSearch } from './register-search'
import { RegisterSummary } from './register-summary'

type Props = {
  step: ImportStep
  /** The job is still staged (Preview and Import need it). */
  staged: boolean
  project: ProjectDetail
  jobId: string
  search: RegisterSearch
  go: (patch: Partial<RegisterSearch>, replace?: boolean) => unknown
  onCommitting: (committing: boolean) => void
  onBack: () => void
}

/** The steps that work on a staged job: Preview & fix, Import and Summary. */
export function RegisterJobStep({
  step,
  staged,
  project,
  jobId,
  search,
  go,
  onCommitting,
  onBack,
}: Props) {
  if (step === 'preview' && staged) {
    return (
      <RegisterPreview
        project={project}
        jobId={jobId}
        onlyErrors={search.errors === true}
        page={search.page ?? 1}
        onOnlyErrors={(on) => void go({ errors: on ? true : undefined, page: undefined }, true)}
        onPage={(page) => void go({ page: page > 1 ? page : undefined })}
      />
    )
  }
  if (step === 'import' && staged) {
    return (
      <RegisterImportStep
        projectName={project.name}
        jobId={jobId}
        onCommitting={onCommitting}
        onImported={() => void go({ step: 'summary' }, true)}
        onBack={onBack}
        onRecheck={() => void go({ step: 'preview' })}
      />
    )
  }
  if (step === 'summary') {
    return (
      <RegisterSummary
        project={project}
        jobId={jobId}
        onContinue={() => void go({ step: 'preview' })}
      />
    )
  }
  return null
}
