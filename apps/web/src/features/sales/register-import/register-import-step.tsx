import { useQuery, useQueryClient } from '@tanstack/react-query'
import { apiErrorMessage, errorReason } from '@vento/ui/lib/api-errors'
import { useOnline } from '@vento/ui/lib/connection'
import { isNetworkFailure } from '@vento/ui/lib/error-data'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { LoaderCircleIcon } from 'lucide-react'
import { type ReactNode, useId, useState } from 'react'
import { toast } from 'sonner'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { StepBar } from '@/features/import/step-footer'
import { StepTitle } from '@/features/import/step-title'
import { client } from '@/lib/orpc'
import {
  refreshAfterRegister,
  registerCountsQuery,
  registerImportsKey,
  registerRowsKey,
} from './register-queries'
import {
  allocatedLine,
  OVERDUE_NOTE,
  paidLine,
  plural,
  REGISTER_COPY,
  rowsText,
  skippedLine,
  stillNeedFixing,
  undoFromToday,
} from './register-words'

type Props = {
  projectName: string
  jobId: string
  /** While the import runs, and once it has: the page stops asking before leaving. */
  onCommitting: (on: boolean) => void
  onImported: () => void
  onBack: () => void
  /** The rows changed since they were checked: check again, back on the preview. */
  onRecheck: () => void
}

/** Refusals that send the person back to the preview to look again. */
const LOOK_AGAIN = new Set(['rows_changed', 'rows_need_fixing'])

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-heading font-semibold text-lg tabular-nums">{children}</dd>
    </div>
  )
}

/**
 * Import (board ImportWizard, step 4; plan §6): units, sales and buyers to be added, paid to date
 * per currency, that nobody is messaged, and the one button that writes it all in one
 * transaction, "Import 238 rows". Off while offline or while a row still needs fixing.
 */
export function RegisterImportStep({
  projectName,
  jobId,
  onCommitting,
  onImported,
  onBack,
  onRecheck,
}: Props) {
  const id = useId()
  const online = useOnline()
  const queryClient = useQueryClient()
  const counts = useQuery(registerCountsQuery(jobId))
  const [pending, setPending] = useState(false)
  const [rechecking, setRechecking] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const c = counts.data

  if (!c) {
    return counts.isError ? (
      <p role="alert" className="text-destructive text-sm">
        {apiErrorMessage(counts.error)}
      </p>
    ) : (
      <Skeleton className="h-48 w-full" />
    )
  }

  async function commit() {
    setError(null)
    setPending(true)
    onCommitting(true)
    try {
      await client.sales.registerImport.commit({ jobId })
      // The staged rows are gone: no Back into a live preview.
      queryClient.removeQueries({ queryKey: registerCountsQuery(jobId).queryKey })
      queryClient.removeQueries({ queryKey: registerRowsKey(jobId) })
      refreshAfterRegister(queryClient)
      toast.success(`Sales register imported · ${rowsText(c?.ready ?? 0)}`)
      onImported()
    } catch (caught) {
      onCommitting(false)
      setError(caught)
      // The import may have gone through before the line dropped (or in another tab): read the
      // history again, and the page moves to the summary if it did.
      if (isNetworkFailure(caught) || errorReason(caught) === 'job_not_staged') {
        void queryClient.invalidateQueries({ queryKey: registerImportsKey() })
        void queryClient.invalidateQueries({ queryKey: registerCountsQuery(jobId).queryKey })
      }
    } finally {
      setPending(false)
    }
  }

  async function recheck() {
    setRechecking(true)
    try {
      const fresh = await client.sales.registerImport.check({ jobId })
      queryClient.setQueryData(registerCountsQuery(jobId).queryKey, fresh)
      void queryClient.invalidateQueries({ queryKey: registerRowsKey(jobId) })
      onRecheck()
    } catch (caught) {
      setError(caught)
    } finally {
      setRechecking(false)
    }
  }

  const lookAgain = LOOK_AGAIN.has(errorReason(error) ?? '')
  const off = pending || !online || c.needsFix > 0 || c.ready === 0
  const paid = paidLine(c.paid)
  return (
    // Phones: room under the last line for the sticky step bar.
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-4 max-md:pb-24">
      <StepTitle id={`${id}-title`}>
        Ready to import {rowsText(c.ready)} into {projectName}
      </StepTitle>
      <dl className="grid grid-cols-2 gap-4 rounded-lg border bg-card p-4 text-sm lg:grid-cols-4">
        <Fact label="Units">
          {c.units.new.toLocaleString('en-NG')} new
          {c.units.existing > 0 && (
            <span className="block font-normal font-sans text-muted-foreground text-xs">
              {plural(c.units.existing, 'unit', 'units')} already in Vento Real Estate
            </span>
          )}
        </Fact>
        <Fact label="Sales">
          {c.sales.toLocaleString('en-NG')}
          {c.allocated > 0 && (
            <span className="block font-normal font-sans text-muted-foreground text-xs">
              {allocatedLine(c.allocated)}
            </span>
          )}
        </Fact>
        <Fact label="Buyers">
          {c.buyers.new.toLocaleString('en-NG')} new
          {c.buyers.matched > 0 && (
            <span className="block font-normal font-sans text-muted-foreground text-xs">
              {c.buyers.matched.toLocaleString('en-NG')} already in Vento Real Estate
            </span>
          )}
        </Fact>
        <Fact label="Paid to date">{paid ?? 'None'}</Fact>
      </dl>
      {c.skipped > 0 && <p className="text-muted-foreground text-sm">{skippedLine(c.skipped)}</p>}
      {c.blockedRows > 0 && (
        <p className="text-sm">
          {plural(c.blockedRows, 'sale is', 'sales are')} on land under a caveat. They're recorded
          as existing sales; new sales there stay blocked.
        </p>
      )}
      <div className="flex flex-col gap-1 rounded-lg bg-muted/60 px-4 py-3 text-muted-foreground text-sm">
        <p>
          {REGISTER_COPY.noMessages} You can undo this whole import until {undoFromToday()}.
        </p>
        {c.sales > 0 && <p>{OVERDUE_NOTE}</p>}
      </div>
      {error !== null && (
        <div className="flex flex-col items-start gap-2">
          <SaveErrorAlert error={error} />
          {lookAgain && (
            <Button
              variant="outline"
              onClick={() => void recheck()}
              disabled={rechecking}
              className="max-md:h-11"
            >
              {rechecking && <LoaderCircleIcon aria-hidden className="animate-spin" />}
              Check rows again
            </Button>
          )}
        </div>
      )}
      <StepBar>
        <Button variant="outline" onClick={onBack} disabled={pending} className="max-md:h-11">
          Back
        </Button>
        {/* Always there, so a message arriving never moves the buttons. */}
        <span id={`${id}-why`} role="status" className="flex-1 text-muted-foreground text-sm">
          {!online ? REGISTER_COPY.offline : c.needsFix > 0 ? stillNeedFixing(c.needsFix) : ''}
        </span>
        <Button
          onClick={() => void commit()}
          disabled={off}
          aria-describedby={off && (!online || c.needsFix > 0) ? `${id}-why` : undefined}
          className="max-md:h-11"
        >
          {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
          Import {rowsText(c.ready)}
        </Button>
      </StepBar>
    </section>
  )
}
