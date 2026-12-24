import { Link } from '@tanstack/react-router'
import type { BoqPendingChange, ProjectPhase } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { ChevronDownIcon, Clock3Icon } from 'lucide-react'
import { useId, useState } from 'react'
import { CHANGE_COPY, moreLine, stripTitle } from './budget-change-words'
import { QUIET_LINK } from './pending-parts'
import { PendingRow } from './pending-row'

/** Rows shown folded, and at most when open; the rest are counted, with Open Approvals. */
export const STRIP_PREVIEW = 3
export const STRIP_CAP = 10

type Props = {
  changes: readonly BoqPendingChange[]
  projectId: string
  /** Above the table, each line names its phase (the strip isn't under one). */
  phaseOf?: (phaseId: string) => ProjectPhase | undefined
  /** Waiting changes past the 50 the BoQ lists (`pendingTotal`): counted, to Approvals. */
  more?: number
  className?: string
}

/**
 * "2 changes waiting for approval" (plan §9, BoQ tab): changes that aren't on a row of this page
 * yet, mostly items being added, each with who decides it and, for the maker, **Cancel request**.
 * It stays short whatever waits: the first 3, **Show all** for up to 10, then "and 32 more" with
 * **Open Approvals**. The heading's chevron folds it again.
 */
export function PendingStrip({ changes, projectId, phaseOf, more = 0, className }: Props) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const count = changes.length + Math.max(0, more)
  if (count === 0) return null
  const folds = count > STRIP_PREVIEW
  const shown = changes.slice(0, open ? STRIP_CAP : STRIP_PREVIEW)
  const rest = count - shown.length
  return (
    <section
      aria-labelledby={id}
      className={cn(
        'flex flex-col gap-2 rounded-lg border border-status-amber-border bg-status-amber-bg px-3.5 py-3 text-sm',
        className,
      )}
    >
      <h3 id={id} className="font-semibold text-status-amber-fg">
        {folds ? (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={`${id}-list`}
            onClick={() => setOpen((o) => !o)}
            className="-mx-1 inline-flex min-h-6 items-center gap-2 rounded-sm px-1 text-left outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11"
          >
            <Clock3Icon aria-hidden className="size-4 shrink-0" />
            {stripTitle(count)}
            <ChevronDownIcon
              aria-hidden
              className={cn(
                'size-4 shrink-0 transition-transform duration-150 motion-reduce:transition-none',
                open && 'rotate-180',
              )}
            />
          </button>
        ) : (
          <span className="inline-flex items-center gap-2">
            <Clock3Icon aria-hidden className="size-4 shrink-0" />
            {stripTitle(count)}
          </span>
        )}
      </h3>
      <ul id={`${id}-list`} className="flex flex-col divide-y divide-status-amber-border">
        {shown.map((change) => (
          <PendingRow
            key={change.requestId}
            change={change}
            projectId={projectId}
            phase={phaseOf && change.phaseId ? phaseOf(change.phaseId) : undefined}
          />
        ))}
        {rest > 0 && (
          <li className="flex flex-wrap items-center gap-x-1 py-2 text-muted-foreground first:pt-1 last:pb-0">
            {!open && changes.length > shown.length ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setOpen(true)}
                className="-ml-2 font-semibold text-link max-md:h-11"
              >
                {CHANGE_COPY.showAll(count)}
              </Button>
            ) : (
              <>
                {moreLine(rest, shown.length > 0)}
                <span aria-hidden>·</span>
                <Link to="/approvals" className={QUIET_LINK}>
                  {CHANGE_COPY.openApprovals}
                </Link>
              </>
            )}
          </li>
        )}
      </ul>
    </section>
  )
}
