import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import { PageHeader } from '@vento/ui/components/page-header'
import { useEffect, useRef, useState } from 'react'
import { JobGone, RecheckDialog } from '@/features/import/flow-notices'
import { ImportSteps } from '@/features/import/import-steps'
import { LeaveGuard } from '@/features/import/leave-guard'
import { MapStep } from '@/features/import/map-step'
import { StepFooter } from '@/features/import/step-footer'
import { backFrom, nextOff } from '@/features/import/step-rules'
import { UploadStep } from '@/features/import/upload-step'
import { useJobState } from '@/features/import/use-job-state'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { usePageTitle } from '@/features/shell/use-page-title'
import { can } from '@/lib/permissions'
import { ProjectLoadError, ProjectSkeleton } from '../../detail/project-states'
import { projectQuery } from '../../projects-queries'
import { BOQ_FIELDS } from './boq-fields'
import { LazyImportHistory } from './boq-history'
import { discardImport } from './import-actions'
import type { Draft } from './import-draft'
import { importCountsQuery, importsQuery, jobQueries } from './import-queries'
import { ImportReview } from './import-review'
import { type ImportSearch, type ImportStep as Step, validateImportSearch } from './import-search'
import { ImportStep } from './import-step'
import { IMPORT_COPY, steps } from './import-words'
import { BackToProject, CantImport } from './page-notices'
import { PreviewStep } from './preview-step'
import { StartProblem } from './start-problem'
import { SummaryStep } from './summary-step'
import { fixedJobs } from './use-fixes'
import { useStartImport } from './use-start-import'

const route = getRouteApi('/_app/_shell/projects/$projectId_/import-boq')

/**
 * Import BoQ (boards ImportWizard, ImportMobile; plan §9): Upload · Map columns · Preview & fix
 * · Import · Summary. The file is read in the browser and never kept (decision 0033); from
 * Preview on, the staged job is in the address, so Back, Next and a reload keep it, and a job
 * that isn't this person's waiting import on this project is never shown as one (S4).
 */
export function BoqImportPage() {
  const { projectId } = route.useParams()
  const search = validateImportSearch(route.useSearch() as Record<string, unknown>)
  const navigate = route.useNavigate()
  const queryClient = useQueryClient()
  const access = useEffectiveAccess()
  const project = useQuery(projectQuery(projectId))
  // Not "recently opened": a wizard whose file isn't kept, and ⌘K already offers it (UI review 13).
  usePageTitle(project.data ? `${IMPORT_COPY.title} · ${project.data.name}` : IMPORT_COPY.title, {
    module: 'projects',
    recent: false,
  })
  const [draft, setDraft] = useState<Draft | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [committing, setCommitting] = useState(false)
  const [recheck, setRecheck] = useState(false)
  const starting = useStartImport(projectId)
  const sender = useRef<AbortController | null>(null)
  const step: Step = search.step ?? 'upload'
  const job = search.job
  const state = useJobState(
    jobQueries(projectId, job),
    projectId,
    job,
    step === 'preview' || step === 'import',
  )
  // A summary whose job is staged again (rejected, expired or cancelled): Import isn't done, so
  // the steps don't tick it. The summary's own read (shared cache).
  const history = useQuery({ ...importsQuery(projectId), enabled: step === 'summary' && !!job })
  const staged = history.data?.items.find((j) => j.id === job)?.status === 'staged'
  // The counts the preview keeps current (shared cache; read only here).
  const needsFix = useQuery({ ...importCountsQuery(job ?? ''), enabled: false }).data?.needsFix
  const go = (patch: ImportSearch, replace = false) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace })

  // Leaving (or unmounting) stops sending at once (C1).
  useEffect(() => () => sender.current?.abort(), [])
  // A reload loses the file (it's never kept): Map goes back to Upload, saying why (T6).
  const lost = step === 'map' && !draft
  useEffect(() => {
    if (lost) {
      setNotice(IMPORT_COPY.pickAgain)
      void go({ step: undefined, job: undefined }, true)
    }
    if (state.kind === 'imported') void go({ step: 'summary' }, true)
  })

  const p = project.data
  if (project.isError && !p) {
    return (
      <ProjectLoadError
        error={project.error}
        retrying={project.isFetching}
        onRetry={() => void project.refetch()}
      />
    )
  }
  if (!p) return <ProjectSkeleton />
  if (search.review && job) {
    // An approver's read-only look at a waiting import: no steps, nothing to leave or discard.
    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
        <PageHeader title={IMPORT_COPY.title} />
        <ImportReview
          project={p}
          requestId={search.review}
          jobId={job}
          page={search.page ?? 1}
          onPage={(page) => void go({ page: page > 1 ? page : undefined })}
        />
      </div>
    )
  }
  const allowed = p.readOnly === null && can(access.permissions, 'projects', 'create')
  const sending = starting.sending !== null
  // A job that isn't this person's waiting import here, or a step that needs one (S4, C3): said
  // in place, the steps back at the start, Choose a file the one action (UI review 4).
  const gone =
    state.kind === 'gone'
      ? state.message
      : (step === 'preview' || step === 'import') && !job
        ? IMPORT_COPY.pickAgain
        : null
  const shown: Step = gone ? 'upload' : step === 'summary' && staged ? 'import' : step

  async function check(confirmed = false) {
    if (!draft) return
    // Back from Preview with fixes made: checking again starts over, so ask first.
    if (search.job && fixedJobs.has(search.job) && !confirmed) return setRecheck(true)
    const controller = new AbortController()
    sender.current = controller
    const jobId = await starting.start(draft, controller.signal)
    if (jobId && !controller.signal.aborted) {
      void go({ step: 'preview', job: jobId, page: undefined, errors: undefined })
    }
  }

  async function next() {
    if (step === 'upload') return void go({ step: 'map' })
    if (step === 'map') return void check()
    if (step === 'preview') return void go({ step: 'import' })
  }
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 pb-28 md:pb-0">
      <BackToProject projectId={projectId} name={p.name} />
      <PageHeader title={IMPORT_COPY.title} />
      {!allowed ? (
        <CantImport readOnly={p.readOnly !== null} />
      ) : (
        <>
          <ImportSteps steps={steps} current={shown} />
          {step === 'upload' && (
            <UploadStep
              projectName={p.name}
              fields={BOQ_FIELDS}
              words={IMPORT_COPY}
              draft={draft}
              onDraft={setDraft}
              notice={notice ?? (job && !draft ? IMPORT_COPY.pickAgain : null)}
            />
          )}
          {step === 'map' && draft && (
            <MapStep fields={BOQ_FIELDS} words={IMPORT_COPY} draft={draft} onDraft={setDraft} />
          )}
          {step === 'map' && <StartProblem error={starting.error} projectId={projectId} />}
          {gone && (
            <JobGone onChoose={() => void go({ step: undefined, job: undefined }, true)}>
              {gone}
            </JobGone>
          )}
          {step === 'preview' && job && state.kind === 'staged' && (
            <PreviewStep
              project={p}
              jobId={job}
              onlyErrors={search.errors === true}
              page={search.page ?? 1}
              onOnlyErrors={(on) =>
                void go({ errors: on ? true : undefined, page: undefined }, true)
              }
              onPage={(page) => void go({ page: page > 1 ? page : undefined })}
            />
          )}
          {step === 'import' && job && state.kind === 'staged' && (
            <ImportStep
              project={p}
              jobId={job}
              onCommitting={setCommitting}
              onImported={() => void go({ step: 'summary' }, true)}
              onBack={() => void go(backFrom(step, draft))}
            />
          )}
          {step === 'summary' && job && <SummaryStep project={p} jobId={job} />}
          {step !== 'summary' && step !== 'import' && !gone && (
            <StepFooter
              step={step}
              backOff={sending}
              nextOff={nextOff({
                step,
                fields: BOQ_FIELDS,
                draft,
                sending,
                staged: state.kind === 'staged',
                needsFix,
              })}
              onBack={() => void go(backFrom(step, draft))}
              onNext={() => void next()}
              sending={starting.sending}
              needsFix={step === 'preview' ? needsFix : undefined}
            />
          )}
        </>
      )}
      {allowed && (
        <LazyImportHistory
          projectId={projectId}
          open={search.imports === true}
          onClose={() => void go({ imports: undefined }, true)}
          canUndo={p.can.edit}
        />
      )}
      <RecheckDialog
        open={recheck}
        onOpenChange={setRecheck}
        onConfirm={() => {
          setRecheck(false)
          void check(true)
        }}
      />
      <LeaveGuard
        active={
          allowed &&
          step !== 'summary' &&
          !committing &&
          state.kind !== 'imported' &&
          (draft !== null || (Boolean(job) && !gone) || sending)
        }
        // Say what leaving really does: rows sent are discarded; a file alone just isn't kept.
        rowsSent={(Boolean(job) && !gone) || sending}
        onLeave={async () => {
          // Stop sending first, then discard whatever was started (C1).
          sender.current?.abort()
          const started = (state.kind === 'staged' ? job : undefined) ?? starting.started.current
          if (started) await discardImport(queryClient, projectId, started)
        }}
      />
    </div>
  )
}
