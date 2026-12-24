import { useQuery } from '@tanstack/react-query'
import { PHASE_LABELS, type ProjectDetail } from '@vento/shared'
import { apiErrorMessage } from '@vento/ui/lib/api-errors'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { Checkbox } from '@vento/ui/ui/checkbox'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { useId } from 'react'
import { StepTitle } from '@/features/import/step-title'
import { TeamPagination } from '@/features/team/team-pagination'
import { naira } from '../money-words'
import { importCountsQuery, importRowsQuery, PREVIEW_PAGE_SIZE } from './import-queries'
import { countsLine, IMPORT_COPY, itemsText, totalsLine } from './import-words'
import { PreviewCards, PreviewTable } from './preview-rows'
import { useImportFixes } from './use-fixes'

/** The preview row (or its fixes line) an element is in, by row number. */
function rowOf(el: Element | null): string | null {
  const part = el?.closest('[data-import-row],[data-import-fixes]')
  return part?.getAttribute('data-import-row') ?? part?.getAttribute('data-import-fixes') ?? null
}

type Props = {
  project: ProjectDetail
  jobId: string
  onlyErrors: boolean
  page: number
  onOnlyErrors: (on: boolean) => void
  onPage: (page: number) => void
}

/**
 * Preview & fix (board ImportWizard, step 3): the counts, "Show only rows that need fixing",
 * every row as the server read it with its problems and quick fixes, each phase's total, and
 * the file's total beside the one to be imported (rates rounded to the kobo).
 */
export function PreviewStep({ project, jobId, onlyErrors, page, onOnlyErrors, onPage }: Props) {
  const id = useId()
  const phone = useMediaQuery(PHONE_QUERY)
  const counts = useQuery(importCountsQuery(jobId))
  const rows = useQuery(importRowsQuery(jobId, onlyErrors, page))
  const fixes = useImportFixes(jobId)
  const c = counts.data

  if (counts.isError && !c) {
    return (
      <p role="alert" className="text-destructive text-sm">
        {apiErrorMessage(counts.error)}
      </p>
    )
  }
  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <StepTitle id={`${id}-title`}>Preview & fix</StepTitle>
        <p role="status" aria-live="polite" className="text-sm tabular-nums">
          {c ? countsLine(c) : <Skeleton className="inline-block h-3.5 w-64 align-middle" />}
        </p>
      </div>
      {/* Only while something needs fixing (or the filter is on, so it can be turned off). */}
      {/* Off while nothing needs fixing (kept in place so the page doesn't jump); a filter
          already on can always be turned off. Its label is a sibling, tall enough to tap. */}
      <div className="flex w-fit items-center gap-2 text-sm">
        <Checkbox
          id={`${id}-errors`}
          checked={onlyErrors}
          disabled={!onlyErrors && (c?.needsFix ?? 0) === 0}
          onCheckedChange={(v) => onOnlyErrors(v === true)}
        />
        <label
          htmlFor={`${id}-errors`}
          className="cursor-pointer peer-disabled:cursor-default peer-disabled:text-muted-foreground max-md:flex max-md:min-h-11 max-md:items-center max-md:pr-2"
        >
          {IMPORT_COPY.onlyErrors}
        </label>
      </div>
      <p role="alert" className="text-status-amber-fg text-sm empty:hidden">
        {fixes.problem ?? ''}
      </p>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: focus bookkeeping only, nothing to operate. */}
      <div
        aria-busy={rows.isFetching || undefined}
        // A fixed row leaves the "needs fixing" list once focus moves off it (UI review 1).
        onBlur={(e) => {
          if (rowOf(e.target) !== rowOf(e.relatedTarget)) fixes.settle()
        }}
        className={cn(
          'flex flex-col gap-3',
          rows.isPlaceholderData && rows.isFetching && 'opacity-60',
        )}
      >
        {!rows.data ? (
          rows.isError ? (
            <p role="alert" className="text-destructive text-sm">
              {apiErrorMessage(rows.error)}
            </p>
          ) : (
            <div aria-hidden className="flex flex-col gap-2">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          )
        ) : rows.data.items.length === 0 ? (
          <p className="rounded-lg border bg-card px-4 py-6 text-center text-muted-foreground text-sm">
            {onlyErrors ? 'Nothing needs fixing.' : 'No rows to show.'}
          </p>
        ) : phone ? (
          <PreviewCards rows={rows.data.items} project={project} fixes={fixes} />
        ) : (
          <PreviewTable rows={rows.data.items} project={project} fixes={fixes} />
        )}
        {rows.data && (
          <TeamPagination
            page={page}
            pageSize={PREVIEW_PAGE_SIZE}
            total={rows.data.total}
            onPage={onPage}
          />
        )}
      </div>
      {c && (
        <div className="flex flex-col gap-2 rounded-lg border bg-card p-4 text-sm tabular-nums">
          <h3 className="font-semibold">By phase</h3>
          <ul className="flex flex-col gap-1">
            {c.perPhase.map((p) => (
              <li key={p.phase} className="flex justify-between gap-3">
                <span>
                  {PHASE_LABELS[p.phase]}{' '}
                  <span className="text-muted-foreground">· {itemsText(p.items)}</span>
                </span>
                <span className="font-medium">{naira(p.total)}</span>
              </li>
            ))}
          </ul>
          <p className="border-t pt-2 text-muted-foreground">{totalsLine(c)}</p>
        </div>
      )}
    </section>
  )
}
