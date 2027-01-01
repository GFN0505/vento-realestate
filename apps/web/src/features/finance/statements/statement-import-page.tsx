import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, useNavigate } from '@tanstack/react-router'
import {
  type CollectionAccountRow,
  collectionAccountLabel,
  type StatementField,
} from '@vento/shared'
import { PageHeader } from '@vento/ui/components/page-header'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { useCallback, useEffect, useRef, useState } from 'react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { LoadError } from '@/features/contacts/contacts-states'
import { FLOW_COPY } from '@/features/import/import-copy'
import type { ImportDraft } from '@/features/import/import-draft'
import { ImportSteps } from '@/features/import/import-steps'
import { LeaveGuard } from '@/features/import/leave-guard'
import { MapStep } from '@/features/import/map-step'
import { usePageTitle } from '@/features/shell/use-page-title'
import { client } from '@/lib/orpc'
import { accountsInput, accountsQuery } from '../accounts/accounts-queries'
import { AccountPick } from './account-pick'
import { BackToAccounts } from './back-link'
import { ImportBar } from './import-bar'
import { allImported, guardsLeaving } from './preview-extras'
import { statementFields } from './statement-fields'
import { type ImportFacts, StatementPreviewStep } from './statement-preview'
import { refreshStatements, statementPreviewQuery } from './statement-queries'
import { leavesStatementImport, validateImportStatementSearch } from './statement-search'
import { StatementUpload } from './statement-upload'
import { STATEMENT_COPY } from './statement-words'
import { useStatementImport } from './use-statement-import'

const route = getRouteApi('/_app/_shell/finance/bank-accounts_/import')

const STEPS = [
  { key: 'upload', label: 'Upload' },
  { key: 'map', label: 'Map columns' },
  { key: 'preview', label: 'Preview' },
] as const

/** A live bank account (never a gateway or an archived one) takes a statement. */
export const takesStatements = (a: CollectionAccountRow) => a.kind === 'bank' && !a.archived

/**
 * Import statement (boards ImportWizard, ImportMobile; plan §7): Upload · Map columns · Preview on
 * one bank account, in 3 clicks when the columns are as last time. The file is read here and
 * never kept (decision 0033); from Preview the staged job is in the address. **Import 42 lines**
 * lands on the matching page.
 */
export function StatementImportPage() {
  usePageTitle(STATEMENT_COPY.importTitle, { module: 'finance', recent: false })
  const raw = route.useSearch() as Record<string, unknown> & { entity?: string }
  const search = validateImportStatementSearch(raw)
  const accounts = useQuery(accountsQuery(accountsInput({ entity: raw.entity })))
  const live = (accounts.data?.items ?? []).filter(takesStatements)
  const account = live.find((a) => a.id === search.account)
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 pb-28 md:pb-0">
      <BackToAccounts />
      <PageHeader
        title={STATEMENT_COPY.importTitle}
        description={
          account ? `${collectionAccountLabel(account)} · ${account.entityName}` : undefined
        }
      />
      {accounts.isError && !accounts.data ? (
        <LoadError
          message={STATEMENT_COPY.loadError}
          retrying={accounts.isFetching}
          onRetry={() => void accounts.refetch()}
        />
      ) : !accounts.data ? (
        <Skeleton aria-hidden className="h-48 w-full rounded-[10px]" />
      ) : account ? (
        <AccountImport key={account.id} account={account} />
      ) : (
        <AccountPick accounts={live} />
      )}
    </div>
  )
}

function AccountImport({ account }: { account: CollectionAccountRow }) {
  const navigate = route.useNavigate()
  const toPage = useNavigate()
  const queryClient = useQueryClient()
  const search = validateImportStatementSearch(route.useSearch() as Record<string, unknown>)
  const [draft, setDraft] = useState<ImportDraft<StatementField> | null>(null)
  const [asLast, setAsLast] = useState(false)
  const [facts, setFacts] = useState<ImportFacts | null>(null)
  const [committing, setCommitting] = useState(false)
  const [commitError, setCommitError] = useState<unknown>(null)
  const starting = useStatementImport(account.id)
  // Filled by the Preview step's own read; this only looks.
  const preview = useQuery({ ...statementPreviewQuery(search.job ?? ''), enabled: false })
  const sender = useRef<AbortController | null>(null)
  const step = search.step ?? 'upload'
  const job = search.job
  const go = (patch: Partial<typeof search>, replace = false) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace })
  useEffect(() => () => sender.current?.abort(), [])
  // A reload loses the file (it's never kept): Map goes back to Upload.
  const lost = (step === 'map' && !draft) || (step === 'preview' && !job)
  // A file that's all in already has nothing to lose: leaving never asks.
  const allIn = step === 'preview' && preview.data !== undefined && allImported(preview.data)
  useEffect(() => {
    if (lost) void go({ step: undefined, job: undefined }, true)
  })
  const onFacts = useCallback((f: ImportFacts | null) => setFacts(f), [])

  async function check() {
    if (!draft) return
    const controller = new AbortController()
    sender.current = controller
    const jobId = await starting.start(draft, controller.signal)
    if (jobId && !controller.signal.aborted) void go({ step: 'preview', job: jobId })
  }

  async function commit() {
    if (!job || !facts || committing) return
    setCommitting(true)
    setCommitError(null)
    try {
      const { statementId } = await client.statements.import({ jobId: job, ...facts })
      // The job is done: its preview is never read again (the server answers 409 now).
      await queryClient.cancelQueries({ queryKey: statementPreviewQuery(job).queryKey })
      queryClient.removeQueries({ queryKey: statementPreviewQuery(job).queryKey })
      await refreshStatements(queryClient)
      await toPage({
        to: '/finance/bank-accounts/statements/$statementId',
        params: { statementId },
        search: (prev) => ({ entity: (prev as { entity?: string }).entity }),
      })
    } catch (caught) {
      setCommitError(caught)
      setCommitting(false)
    }
  }

  const label = collectionAccountLabel(account)
  const shown = step === 'preview' ? 'preview' : step === 'map' ? 'map' : 'upload'
  return (
    <>
      <ImportSteps steps={STEPS} current={shown} />
      {step === 'upload' && (
        <StatementUpload
          account={account}
          label={label}
          draft={draft}
          asLast={asLast}
          onDraft={(d, matched) => {
            setDraft(d)
            setAsLast(matched)
          }}
          onChange={() => void go({ step: 'map' })}
        />
      )}
      {step === 'map' && draft && (
        <MapStep fields={statementFields} words={FLOW_COPY} draft={draft} onDraft={setDraft} />
      )}
      {(step === 'map' || step === 'upload') && <SaveErrorAlert error={starting.error} />}
      {step === 'preview' && job && (
        <StatementPreviewStep jobId={job} onFacts={onFacts} draft={draft} />
      )}
      {step === 'preview' && <SaveErrorAlert error={commitError} />}
      <ImportBar
        step={shown}
        draft={draft}
        asLast={asLast}
        sending={starting.sending}
        facts={facts}
        committing={committing}
        jobId={job}
        onBack={() =>
          void go(
            step === 'preview' && draft && !asLast
              ? { step: 'map', job: undefined }
              : { step: undefined, job: undefined },
          )
        }
        onNext={() => (step === 'upload' && !asLast ? void go({ step: 'map' }) : void check())}
        onImport={() => void commit()}
      />
      <LeaveGuard
        active={guardsLeaving({ committing, allIn, started: draft !== null || Boolean(job) })}
        rowsSent={Boolean(job) || starting.sending !== null}
        onLeave={async () => sender.current?.abort()}
        blocks={leavesStatementImport}
      />
      <span className="sr-only" aria-live="polite">
        {asLast && step === 'upload' ? `${STATEMENT_COPY.columnsAsLast} for ${label}` : ''}
      </span>
    </>
  )
}
