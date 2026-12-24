import { useQuery } from '@tanstack/react-query'
import { getRouteApi } from '@tanstack/react-router'
import type { RegisterField } from '@vento/shared'
import { PageHeader } from '@vento/ui/components/page-header'
import { useEffect, useRef, useState } from 'react'
import { JobGone, RecheckDialog } from '@/features/import/flow-notices'
import { FLOW_COPY, IMPORT_STEP_LABELS } from '@/features/import/import-copy'
import type { ImportDraft } from '@/features/import/import-draft'
import { ImportSteps } from '@/features/import/import-steps'
import { LeaveGuard } from '@/features/import/leave-guard'
import { MapStep } from '@/features/import/map-step'
import { StepFooter } from '@/features/import/step-footer'
import { backFrom, type ImportStep, nextOff } from '@/features/import/step-rules'
import { UploadStep } from '@/features/import/upload-step'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { ProjectLoadError, ProjectSkeleton } from '@/features/projects/detail/project-states'
import { projectQuery } from '@/features/projects/projects-queries'
import { usePageTitle } from '@/features/shell/use-page-title'
import { canImportSales, paidLock } from './register-access'
import { registerFields } from './register-fields'
import { LazyRegisterHistory } from './register-history'
import { RegisterJobStep } from './register-job-step'
import { BackToUnits, CantImport, PickProject, StartProblem } from './register-page-notices'
import { registerCountsQuery } from './register-queries'
import {
  FRESH_START,
  leavesImport,
  type RegisterSearch,
  validateRegisterSearch,
} from './register-search'
import { REGISTER_COPY } from './register-words'
import { fixedRegisterJobs } from './use-register-fixes'
import { useRegisterImport } from './use-register-import'
import { useRegisterJob } from './use-register-job'

const route = getRouteApi('/_app/_shell/sales_/import')

/**
 * Import sales register (boards ImportWizard, ImportMobile; Sales slice 5 plan §6): Upload · Map
 * columns · Preview & fix · Import · Summary, for the project in the top bar. The file is read in
 * the browser and never kept (decision 0033); from Preview on, the staged job is in the address,
 * so Back, Next and a reload keep it. Owners and Admins only (the route is a 404 for others).
 */
export function RegisterImportPage() {
  const search = validateRegisterSearch(route.useSearch() as Record<string, unknown>)
  const navigate = route.useNavigate()
  const projectId = search.project
  usePageTitle(REGISTER_COPY.title, { module: 'sales', recent: false })
  // Another project picked in the top bar (after Leave and discard): start its import clean.
  const last = useRef(projectId)
  const stale = Boolean(search.job || search.step || search.page || search.errors)
  useEffect(() => {
    const was = last.current
    last.current = projectId
    if (was !== undefined && was !== projectId && stale) {
      void navigate({ search: (prev) => ({ ...prev, ...FRESH_START }), replace: true })
    }
  }, [projectId, stale, navigate])
  if (!projectId) return <PickProject />
  return <ProjectImport key={projectId} projectId={projectId} search={search} />
}

function ProjectImport({ projectId, search }: { projectId: string; search: RegisterSearch }) {
  const navigate = route.useNavigate()
  const access = useEffectiveAccess()
  const project = useQuery(projectQuery(projectId))
  const fields = registerFields(paidLock(access))
  const [draft, setDraft] = useState<ImportDraft<RegisterField> | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [committing, setCommitting] = useState(false)
  const [recheck, setRecheck] = useState(false)
  const starting = useRegisterImport(projectId, fields)
  const sender = useRef<AbortController | null>(null)
  const step: ImportStep = search.step ?? 'upload'
  const job = search.job
  const state = useRegisterJob(projectId, job, step === 'preview' || step === 'import')
  const needsFix = useQuery({ ...registerCountsQuery(job ?? ''), enabled: false }).data?.needsFix
  const go = (patch: Partial<RegisterSearch>, replace = false) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace })

  // Leaving (or unmounting) stops sending at once.
  useEffect(() => () => sender.current?.abort(), [])
  // A reload loses the file (it's never kept): Map goes back to Upload, saying why.
  const lost = step === 'map' && !draft
  useEffect(() => {
    if (lost) {
      setNotice(REGISTER_COPY.pickAgain)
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
  const allowed = p.readOnly === null && canImportSales(access)
  const sending = starting.sending !== null
  const gone =
    state.kind === 'gone'
      ? state.message
      : (step === 'preview' || step === 'import') && !job
        ? REGISTER_COPY.pickAgain
        : null
  const shown: ImportStep = gone ? 'upload' : step

  async function check(confirmed = false) {
    if (!draft) return
    // Back from Preview with fixes made: checking again starts over, so ask first.
    if (job && fixedRegisterJobs.has(job) && !confirmed) return setRecheck(true)
    const controller = new AbortController()
    sender.current = controller
    const jobId = await starting.start(draft, controller.signal)
    if (jobId && !controller.signal.aborted) {
      void go({ step: 'preview', job: jobId, page: undefined, errors: undefined })
    }
  }

  function next() {
    if (step === 'upload') return void go({ step: 'map' })
    if (step === 'map') return void check()
    if (step === 'preview') return void go({ step: 'import' })
  }

  function discard() {
    // Stop sending first, then discard whatever was started.
    sender.current?.abort()
    return starting.discard(state.kind === 'staged' ? job : undefined)
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 pb-28 md:pb-0">
      <BackToUnits projectId={projectId} name={p.name} />
      <PageHeader title={REGISTER_COPY.title} />
      {!allowed ? (
        <CantImport readOnly={p.readOnly !== null} />
      ) : (
        <>
          <ImportSteps steps={IMPORT_STEP_LABELS} current={shown} />
          {step === 'upload' && (
            <UploadStep
              projectName={p.name}
              fields={fields}
              words={{ ...FLOW_COPY, ...REGISTER_COPY, note: REGISTER_COPY.privacy }}
              draft={draft}
              onDraft={setDraft}
              notice={notice ?? (job && !draft ? REGISTER_COPY.pickAgain : null)}
            />
          )}
          {step === 'map' && draft && (
            <MapStep fields={fields} words={FLOW_COPY} draft={draft} onDraft={setDraft} />
          )}
          {step === 'map' && (
            <StartProblem error={starting.error} onHistory={() => void go({ imports: true })} />
          )}
          {gone && (
            <JobGone onChoose={() => void go({ step: undefined, job: undefined }, true)}>
              {gone}
            </JobGone>
          )}
          {job && (
            <RegisterJobStep
              step={step}
              staged={state.kind === 'staged'}
              project={p}
              jobId={job}
              search={search}
              go={go}
              onCommitting={setCommitting}
              onBack={() => void go(backFrom(step, draft))}
            />
          )}
          {step !== 'summary' && step !== 'import' && !gone && (
            <StepFooter
              step={step}
              backOff={sending}
              nextOff={nextOff({
                step,
                fields,
                draft,
                sending,
                staged: state.kind === 'staged',
                needsFix,
              })}
              onBack={() => void go(backFrom(step, draft))}
              onNext={next}
              sending={starting.sending}
              needsFix={step === 'preview' ? needsFix : undefined}
            />
          )}
        </>
      )}
      {allowed && (
        <LazyRegisterHistory
          projectId={projectId}
          open={search.imports === true}
          onClose={() => void go({ imports: undefined }, true)}
          canUndo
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
        rowsSent={(Boolean(job) && !gone) || sending}
        onLeave={discard}
        blocks={leavesImport}
      />
    </div>
  )
}
