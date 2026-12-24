import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { RegisterImportJob } from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import { formatDateTimeYear } from '@vento/ui/lib/format-more'
import { Alert, AlertDescription } from '@vento/ui/ui/alert'
import { Button, buttonVariants } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { CheckCircle2Icon, CircleAlertIcon } from 'lucide-react'
import { type ReactNode, useId, useRef } from 'react'
import { StepTitle } from '@/features/import/step-title'
import { registerImportsQuery } from './register-queries'
import {
  allocatedLine,
  OVERDUE_NOTE,
  paidLine,
  plural,
  REGISTER_COPY,
  undoUntilLine,
} from './register-words'
import { useRegisterUndo } from './use-register-undo'

type Props = { project: { id: string; name: string }; jobId: string; onContinue: () => void }

const outline = buttonVariants({ variant: 'outline', className: 'max-md:h-11' })
const LINK =
  'font-semibold text-link underline-offset-4 hover:underline max-md:inline-flex max-md:min-h-11 max-md:items-center'

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-heading font-semibold text-lg tabular-nums">{children}</dd>
    </div>
  )
}

/**
 * Summary (board ImportWizard, step 5; plan §6): what was added, **View units**, **View sales**,
 * new buyers to collect KYC from (**Open Buyers**, filtered to Not collected), and **Undo
 * import** for 7 days, which asks first.
 */
export function RegisterSummary({ project, jobId, onContinue }: Props) {
  const id = useId()
  const list = useQuery(registerImportsQuery(project.id))
  const job = list.data?.items.find((j) => j.id === jobId)
  // After Undo the dialog closes onto the heading, now "Import undone".
  const heading = useRef<HTMLHeadingElement>(null)
  const undo = useRegisterUndo({ returnFocus: heading })

  if (!job) {
    if (list.isError)
      return <Note>This import couldn't load. Check your connection and try again.</Note>
    if (!list.data) return <Skeleton className="h-48 w-full" />
    return <Note>{REGISTER_COPY.notFound}</Note>
  }
  if (job.status === 'staged') {
    return (
      <Note>
        {REGISTER_COPY.notFinished}{' '}
        <button
          type="button"
          onClick={onContinue}
          className="font-semibold text-link underline-offset-4 hover:underline"
        >
          Continue the import
        </button>
      </Note>
    )
  }
  if (job.status === 'discarded') return <Note>{REGISTER_COPY.notFound}</Note>
  const undone = job.status === 'undone'
  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-4 max-md:pb-24">
      <div className="flex items-start gap-3">
        <CheckCircle2Icon aria-hidden className="mt-0.5 size-6 shrink-0 text-status-emerald" />
        <div className="flex flex-col gap-1">
          <StepTitle id={`${id}-title`} headingRef={heading}>
            {undone ? REGISTER_COPY.undone : REGISTER_COPY.complete}
          </StepTitle>
          <p className="text-muted-foreground text-sm">
            {job.fileName} · by {job.createdBy.name}
            {job.importedAt && ` · ${formatDateTimeYear(job.importedAt)}`}
          </p>
        </div>
      </div>
      {undone ? (
        <p className="text-sm">
          Everything this import added was removed
          {job.undoneAt ? ` on ${formatDate(job.undoneAt)}` : ''}. Nothing else changed.
        </p>
      ) : (
        job.summary && <Added job={job} projectId={project.id} projectName={project.name} />
      )}
      {undo.refusal && (
        <Alert variant="destructive" aria-live="polite">
          <CircleAlertIcon aria-hidden />
          <AlertDescription>{undo.refusal}</AlertDescription>
        </Alert>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Link
          to="/sales/units"
          search={{ project: project.id }}
          preload="intent"
          className={buttonVariants({ className: 'max-md:h-11' })}
        >
          View units
        </Link>
        {!undone && (job.summary?.sales ?? 0) > 0 && (
          <Link
            to="/sales/subscriptions/{-$subscriptionId}"
            params={{ subscriptionId: undefined }}
            search={{ project: project.id }}
            preload="intent"
            className={outline}
          >
            View sales
          </Link>
        )}
      </div>
      {job.undoUntil && !undone && job.canUndo && (
        // Undo is the quiet way back, under the date it lasts until (design review).
        <p className="flex flex-wrap items-center gap-x-1 text-muted-foreground text-sm">
          {undoUntilLine(job.undoUntil)}
          <Button
            variant="link"
            onClick={() => undo.start(job)}
            className="h-auto p-0 font-semibold max-md:min-h-11"
          >
            {REGISTER_COPY.undoImport}
          </Button>
        </p>
      )}
      {undo.dialogs}
    </section>
  )
}

function Added({
  job,
  projectId,
  projectName,
}: {
  job: RegisterImportJob
  projectId: string
  projectName: string
}) {
  const s = job.summary
  if (!s) return null
  const paid = paidLine(s.paid)
  return (
    <>
      <dl className="grid grid-cols-2 gap-4 rounded-lg border bg-card p-4 text-sm lg:grid-cols-4">
        <Fact label="Units added">{s.units.new.toLocaleString('en-NG')}</Fact>
        <Fact label="Sales">{s.sales.toLocaleString('en-NG')}</Fact>
        <Fact label="New buyers">{s.buyers.new.toLocaleString('en-NG')}</Fact>
        {paid && <Fact label="Paid to date">{paid}</Fact>}
      </dl>
      <ul className="flex flex-col gap-1 text-sm">
        {s.units.existing > 0 && (
          <li>
            {plural(s.units.existing, 'unit', 'units')} already in Vento Real Estate marked sold.
          </li>
        )}
        {s.buyers.matched > 0 && (
          <li>
            {plural(s.buyers.matched, 'buyer was', 'buyers were')} already in Vento Real Estate;
            their details didn't change.
          </li>
        )}
        {s.allocated > 0 && <li>{allocatedLine(s.allocated)}, with no letter.</li>}
        {s.typesCreated > 0 && <li>{plural(s.typesCreated, 'unit type', 'unit types')} added.</li>}
        {s.noLandLinked && (
          <li>
            No land linked to {projectName} yet. New sales need it.{' '}
            <Link
              to="/projects/$projectId"
              params={{ projectId }}
              search={{ sheet: 'parcel' }}
              className={LINK}
            >
              Link land
            </Link>
          </li>
        )}
        {s.kycNotCollected > 0 && (
          <li>
            {plural(s.kycNotCollected, 'buyer needs', 'buyers need')} KYC.{' '}
            <Link
              to="/sales/buyers"
              search={{ kyc: 'not_collected' }}
              preload="intent"
              className={LINK}
            >
              Open Buyers
            </Link>
          </li>
        )}
      </ul>
      {s.sales > 0 && (
        <p className="rounded-lg bg-muted/60 px-4 py-3 text-muted-foreground text-sm">
          {OVERDUE_NOTE}
        </p>
      )}
    </>
  )
}

function Note({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="rounded-lg border bg-muted/40 px-4 py-3 text-sm">
      {children}
    </div>
  )
}
