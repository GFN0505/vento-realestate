import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  continuityWords,
  lagosTodayIso,
  moneyText,
  readBalance,
  type StatementField,
  type StatementPreview,
} from '@vento/shared'
import { toastApiError } from '@vento/ui/lib/api-errors'
import { Alert, AlertDescription } from '@vento/ui/ui/alert'
import { Input } from '@vento/ui/ui/input'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { TriangleAlertIcon } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { LoadError } from '@/features/contacts/contacts-states'
import type { ImportDraft } from '@/features/import/import-draft'
import { StepTitle } from '@/features/import/step-title'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import { client } from '@/lib/orpc'
import { AlreadyImported, PreviewSample } from './preview-extras'
import { StatementProblems } from './statement-problems'
import { statementPreviewQuery } from './statement-queries'
import { periodText, previewStrip, STATEMENT_COPY, totalsText } from './statement-words'

/** What Import sends: the last day and, without a balance column, the typed closing balance. */
export type ImportFacts = { periodTo: string; closingBalance: string | null }

/**
 * "612,500,000", "(1,250.50)" or "1,250.50 DR" as the API takes it ("612500000.00"), or null: the
 * server's own reading of a balance cell.
 */
export function closingText(typed: string): string | null {
  const read = readBalance(typed.replace(/[₦$£€]/g, ''))
  return read === 'unreadable' ? null : read
}

type Props = {
  jobId: string
  /** Called with what Import needs once the facts are valid; null while they aren't. */
  onFacts: (facts: ImportFacts | null) => void
  /** The file as mapped, for its first lines (none after a reload: the file stays on the device). */
  draft?: ImportDraft<StatementField> | null
}

/**
 * Preview (plan §7 Import): "42 lines · 12 already imported · 3 rows without an amount left out",
 * the credits and debits (the person's check on a swapped mapping), *Statement to* with **Change**,
 * the closing balance (from the balance column, or typed), the continuity warning, and the rows
 * that can't be read, with **Skip row** only: a bank's figures are evidence and never edited.
 */
export function StatementPreviewStep({ jobId, onFacts, draft }: Props) {
  const preview = useQuery(statementPreviewQuery(jobId))
  const p = preview.data
  if (preview.isError && !p) {
    return (
      <LoadError
        message={STATEMENT_COPY.loadError}
        retrying={preview.isFetching}
        onRetry={() => void preview.refetch()}
      />
    )
  }
  if (!p) {
    return (
      <div aria-hidden className="flex flex-col gap-3">
        <Skeleton className="h-6 w-64" />
        <Skeleton className="h-28 w-full rounded-[10px]" />
      </div>
    )
  }
  return <Facts key={jobId} jobId={jobId} p={p} onFacts={onFacts} draft={draft} />
}

function Facts({ jobId, p, onFacts, draft }: Props & { p: StatementPreview }) {
  const id = useId()
  const queryClient = useQueryClient()
  const [today] = useState(() => lagosTodayIso())
  const last = p.periodTo ?? today
  const [periodTo, setPeriodTo] = useState(last)
  const [changing, setChanging] = useState(false)
  const [typed, setTyped] = useState('')
  const [closingProblem, setClosingProblem] = useState<string | null>(null)
  const needsClosing = p.closingBalance === null
  const closing = needsClosing ? closingText(typed) : null
  const periodOk = periodTo >= last && periodTo <= today
  const ready = p.lines > 0 && p.blocking === 0 && periodOk && (!needsClosing || closing !== null)
  const facts = ready ? { periodTo, closingBalance: needsClosing ? closing : null } : null
  const closingBalance = facts?.closingBalance
  // The page's Import button reads these; it waits while anything is missing.
  useEffect(() => {
    onFacts(ready ? { periodTo, closingBalance: closingBalance ?? null } : null)
  }, [ready, periodTo, closingBalance, onFacts])

  async function skip(rowNumber: number, value: boolean) {
    try {
      const next = await client.statements.skipRow({ jobId, rowNumber, skip: value })
      queryClient.setQueryData(statementPreviewQuery(jobId).queryKey, next)
    } catch (caught) {
      toastApiError(caught)
    }
  }

  if (p.lines === 0 && p.alreadyImported > 0 && p.blocking === 0) return <AlreadyImported p={p} />
  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <StepTitle id={`${id}-title`}>
          {p.periodFrom && p.periodTo ? periodText(p.periodFrom, p.periodTo) : 'Preview'}
        </StepTitle>
        <p role="status" className="font-medium text-sm tabular-nums">
          {previewStrip(p)}
        </p>
        <p className="text-muted-foreground text-sm tabular-nums">
          {totalsText(p.credits, p.debits, p.account.currency)}
        </p>
      </div>
      <PreviewSample draft={draft ?? null} />
      {p.continuity && (
        <Alert variant="warning">
          <TriangleAlertIcon aria-hidden />
          <AlertDescription>
            {continuityWords(
              p.continuity.opening,
              p.continuity.lastClosing,
              p.continuity.lastPeriodTo,
              p.account.currency,
            )}
          </AlertDescription>
        </Alert>
      )}
      <div className="grid gap-4 rounded-[10px] border bg-card p-4 sm:grid-cols-2 sm:p-5">
        {changing ? (
          <LabeledField
            id={`${id}-to`}
            label={STATEMENT_COPY.statementTo}
            error={
              periodOk
                ? null
                : "Pick a day on or after the statement's last line, and not after today."
            }
          >
            <Input
              id={`${id}-to`}
              type="date"
              name="periodTo"
              min={last}
              max={today}
              value={periodTo}
              onChange={(e) => setPeriodTo(e.target.value)}
              {...describedBy(`${id}-to`, periodOk ? null : 'x')}
              className="max-md:h-11"
            />
          </LabeledField>
        ) : (
          <div className="flex flex-col gap-1">
            <span className="font-medium text-sm">{STATEMENT_COPY.statementTo}</span>
            <span className="text-sm tabular-nums">
              {periodText(periodTo, periodTo)} ·{' '}
              <button
                type="button"
                onClick={() => setChanging(true)}
                className="rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center"
              >
                {STATEMENT_COPY.change}
              </button>
            </span>
          </div>
        )}
        {needsClosing ? (
          <LabeledField
            id={`${id}-closing`}
            label={STATEMENT_COPY.closing}
            hint={STATEMENT_COPY.closingHint}
            error={closingProblem}
          >
            <Input
              id={`${id}-closing`}
              name="closingBalance"
              inputMode="decimal"
              autoComplete="off"
              placeholder="612,500,000.00"
              value={typed}
              onChange={(e) => {
                setTyped(e.target.value)
                if (closingText(e.target.value)) setClosingProblem(null)
              }}
              onBlur={() =>
                setClosingProblem(
                  typed && !closingText(typed) ? 'Enter the balance, like 612,500,000.00' : null,
                )
              }
              {...describedBy(`${id}-closing`, closingProblem, true)}
              className="tabular-nums max-md:h-11"
            />
          </LabeledField>
        ) : (
          <ClosingFromColumn p={p} />
        )}
      </div>
      <StatementProblems problems={p.needsFix} onSkip={skip} />
      <p className="text-muted-foreground text-sm">{STATEMENT_COPY.privacy}</p>
    </section>
  )
}

function ClosingFromColumn({ p }: { p: StatementPreview }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="font-medium text-sm">{STATEMENT_COPY.closing}</span>
      <span className="text-sm tabular-nums">
        <span className="font-semibold">
          {moneyText(p.closingBalance ?? '0.00', p.account.currency)}
        </span>
        <span className="text-muted-foreground"> from the balance column</span>
      </span>
    </div>
  )
}
