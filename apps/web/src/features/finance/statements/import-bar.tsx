import { useQuery } from '@tanstack/react-query'
import type { StatementField } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import { LoaderCircleIcon } from 'lucide-react'
import { useId, useMemo } from 'react'
import { bodyRowCount, type ImportDraft, stagedRows } from '@/features/import/import-draft'
import { type Sending, StepBar } from '@/features/import/step-footer'
import { allImported, OpenStatement } from './preview-extras'
import { statementFields } from './statement-fields'
import type { ImportFacts } from './statement-preview'
import { statementPreviewQuery } from './statement-queries'
import type { ImportStatementStep } from './statement-search'
import { importButton, STATEMENT_COPY } from './statement-words'

type Props = {
  step: ImportStatementStep
  draft: ImportDraft<StatementField> | null
  asLast: boolean
  sending: Sending
  facts: ImportFacts | null
  committing: boolean
  jobId: string | undefined
  onBack: () => void
  onNext: () => void
  onImport: () => void
}

/**
 * The steps' action strip (sticky on phones): Back, what's happening, and the step's primary.
 * Upload → Map columns, or straight to Preview with the columns as last time; Preview →
 * **Import 42 lines**. Offline, nothing is sent.
 */
export function ImportBar(p: Props) {
  const id = useId()
  const online = useOnline()
  const preview = useQuery({ ...statementPreviewQuery(p.jobId ?? ''), enabled: false })
  const count = p.draft ? bodyRowCount(p.draft) : 0
  const mapped = p.draft && statementFields.mappingProblem(p.draft.mapping) === null
  // Reading every row is a walk over the file: only on Map columns, once per draft.
  const staged = useMemo(
    () => (p.step === 'map' && p.draft ? stagedRows(statementFields, p.draft).length : 0),
    [p.step, p.draft],
  )
  const off =
    !online ||
    p.sending !== null ||
    p.committing ||
    (p.step === 'upload' && (!p.draft || count === 0 || count > statementFields.maxRows)) ||
    (p.step === 'map' && (!mapped || !p.draft || staged === 0)) ||
    (p.step === 'preview' && !p.facts)
  const status = !online
    ? STATEMENT_COPY.offline
    : p.committing
      ? STATEMENT_COPY.importing
      : p.sending
        ? p.sending.checking
          ? STATEMENT_COPY.checking
          : `Sending lines… ${p.sending.sent.toLocaleString('en-NG')} of ${p.sending.total.toLocaleString('en-NG')}`
        : ''
  const label =
    p.step === 'preview'
      ? importButton(preview.data?.lines ?? 0)
      : p.step === 'map' || p.asLast
        ? 'Check lines'
        : 'Next'
  const busy = p.sending !== null || p.committing
  // Nothing new in the file: the way on is the statement its lines are on, not "Import 0 lines".
  const allIn = p.step === 'preview' && preview.data !== undefined && allImported(preview.data)
  return (
    <StepBar>
      {p.step !== 'upload' && (
        <Button variant="outline" onClick={p.onBack} disabled={busy} className="max-md:h-11">
          Back
        </Button>
      )}
      <span id={id} role="status" className="flex-1 text-muted-foreground text-sm tabular-nums">
        {status}
      </span>
      {allIn ? (
        preview.data?.alreadyIn && <OpenStatement statementId={preview.data.alreadyIn} />
      ) : (
        <Button
          onClick={p.step === 'preview' ? p.onImport : p.onNext}
          disabled={off}
          aria-describedby={off && status ? id : undefined}
          className="tabular-nums max-md:h-11"
        >
          {busy && <LoaderCircleIcon aria-hidden className="animate-spin" />}
          {label}
        </Button>
      )}
    </StepBar>
  )
}
