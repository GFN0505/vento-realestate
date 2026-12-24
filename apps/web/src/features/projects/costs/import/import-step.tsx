import { useQuery } from '@tanstack/react-query'
import type { ProjectDetail } from '@vento/shared'
import { apiErrorMessage } from '@vento/ui/lib/api-errors'
import { useOnline } from '@vento/ui/lib/connection'
import { Alert, AlertDescription } from '@vento/ui/ui/alert'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { LoaderCircleIcon, ShieldIcon } from 'lucide-react'
import { useId } from 'react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { SendForApprovalSheet } from '@/features/approvals/send/send-for-approval-sheet'
import { StepBar } from '@/features/import/step-footer'
import { StepTitle } from '@/features/import/step-title'
import { CHANGE_COPY, importSummary } from '../budget-change-words'
import { ChangeSummaryView } from '../change-summary'
import { boqListQuery } from '../costs-queries'
import { naira } from '../money-words'
import { importCountsQuery } from './import-queries'
import { addedToLine, IMPORT_COPY, itemsText, undoFromToday } from './import-words'
import { useCommitImport } from './use-commit-import'

type Props = {
  project: ProjectDetail
  jobId: string
  /** While the import runs, and once it has: the page stops asking before leaving (C2). */
  onCommitting: (on: boolean) => void
  onImported: () => void
  onBack: () => void
}

/**
 * Import (board ImportWizard, step 4): what will be added, in full, and the one button that
 * writes it, "Import 612 items". One transaction on the server; nothing else saves before it.
 * On a project whose original budget is kept the button is **Send for approval** (decision 0038).
 */
export function ImportStep({ project, jobId, onCommitting, onImported, onBack }: Props) {
  const id = useId()
  const online = useOnline()
  const counts = useQuery(importCountsQuery(jobId))
  const c = counts.data
  // What's on the BoQ already (unfiltered page 1, the tab's own cache): the import adds to it.
  const boq = useQuery(boqListQuery({ projectId: project.id, page: 1 })).data?.summary
  const commit = useCommitImport({ project, jobId, counts: c, onCommitting, onImported })
  const gate = commit.gate

  if (!c) {
    return counts.isError ? (
      <p role="alert" className="text-destructive text-sm">
        {apiErrorMessage(counts.error)}
      </p>
    ) : (
      <Skeleton className="h-40 w-full" />
    )
  }

  const asks = gate?.ask === true
  const blocked = gate?.ask ? gate.blocked : null
  const off =
    commit.pending || !online || c.needsFix > 0 || c.ready === 0 || gate === null || !!blocked

  return (
    // Phones: room under the last line for the sticky step bar.
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-4 max-md:pb-24">
      <StepTitle id={`${id}-title`}>
        {asks
          ? IMPORT_COPY.sendTitle(itemsText(c.ready))
          : `Ready to import ${itemsText(c.ready)} into ${project.name}`}
      </StepTitle>
      <dl className="grid gap-3 rounded-lg border bg-card p-4 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground">Total</dt>
          <dd className="font-heading font-semibold text-lg tabular-nums">{naira(c.total)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">New materials</dt>
          <dd className="font-heading font-semibold text-lg tabular-nums">{c.newMaterials}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Rows skipped</dt>
          <dd className="font-heading font-semibold text-lg tabular-nums">{c.skipped}</dd>
        </div>
      </dl>
      {boq && boq.itemCount > 0 && (
        <p className="text-sm">{addedToLine(c.ready, boq.itemCount, boq.total)}</p>
      )}
      <p className="text-muted-foreground text-sm">
        {asks ? (
          // Nothing happens yet: no Undo window to promise.
          IMPORT_COPY.addedOnceApproved
        ) : (
          <>
            Phase budgets and progress weights will update. You can undo this whole import until{' '}
            {undoFromToday()}.
          </>
        )}
      </p>
      {gate?.ask && (
        <p className="flex items-start gap-2 text-sm">
          <ShieldIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <span>
            {CHANGE_COPY.importNote}
            {gate.chain && <span className="text-muted-foreground"> {gate.chain}</span>}
          </span>
        </p>
      )}
      {blocked && (
        <Alert variant="destructive">
          <AlertDescription>{blocked}</AlertDescription>
        </Alert>
      )}
      {!commit.asking && <SaveErrorAlert error={commit.error} />}
      <StepBar>
        <Button
          variant="outline"
          onClick={onBack}
          disabled={commit.pending}
          className="max-md:h-11"
        >
          Back
        </Button>
        <span id={`${id}-why`} role="status" className="flex-1 text-muted-foreground text-sm">
          {online ? '' : IMPORT_COPY.offline}
        </span>
        <Button
          onClick={commit.start}
          disabled={off}
          aria-describedby={off && !online ? `${id}-why` : undefined}
          className="max-md:h-11"
        >
          {(commit.pending || gate === null) && (
            <LoaderCircleIcon aria-hidden className="animate-spin" />
          )}
          {asks ? CHANGE_COPY.sendForApproval : `Import ${itemsText(c.ready)}`}
        </Button>
      </StepBar>
      <SendForApprovalSheet
        open={commit.asking}
        onOpenChange={(open) => !open && commit.closeAsking()}
        summary={
          <ChangeSummaryView
            note={CHANGE_COPY.importNote}
            summary={importSummary(itemsText(c.ready), c.total, project.name)}
          />
        }
        chain={gate?.ask ? gate.chain : null}
        blocked={blocked}
        pending={commit.pending}
        error={commit.error}
        onSend={commit.send}
      />
    </section>
  )
}
