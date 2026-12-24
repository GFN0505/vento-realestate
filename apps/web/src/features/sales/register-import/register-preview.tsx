import { useQuery } from '@tanstack/react-query'
import { apiErrorMessage } from '@vento/ui/lib/api-errors'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { Checkbox } from '@vento/ui/ui/checkbox'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { useId } from 'react'
import { StepTitle } from '@/features/import/step-title'
import { TeamPagination } from '@/features/team/team-pagination'
import { unitTypesQuery } from '../units/units-queries'
import { GroupBanners } from './group-fixes'
import { RoundingNote, readAsLine } from './preview-notes'
import type { Area } from './register-fixes'
import { RegisterCards, RegisterTable } from './register-preview-rows'
import { PREVIEW_PAGE_SIZE, registerCountsQuery, registerRowsQuery } from './register-queries'
import { REGISTER_COPY, stripLine } from './register-words'
import { useRegisterFixes } from './use-register-fixes'

/** The preview row (or its fixes line) an element is in, by row number. */
function rowOf(el: Element | null): string | null {
  const part = el?.closest('[data-import-row],[data-import-fixes]')
  return part?.getAttribute('data-import-row') ?? part?.getAttribute('data-import-fixes') ?? null
}

type Props = {
  project: { id: string; name: string; areas: readonly Area[] }
  jobId: string
  onlyErrors: boolean
  page: number
  onOnlyErrors: (on: boolean) => void
  onPage: (page: number) => void
}

/**
 * Preview & fix (board ImportWizard, step 3; plan §6): the strip, Vento Real Estate's rounding,
 * a banner per group of rows one answer fixes, and every row as the server read it with its
 * problems and quick fixes. Cards on phones.
 */
export function RegisterPreview({ project, jobId, onlyErrors, page, onOnlyErrors, onPage }: Props) {
  const id = useId()
  const phone = useMediaQuery(PHONE_QUERY)
  const counts = useQuery(registerCountsQuery(jobId))
  const rows = useQuery(registerRowsQuery(jobId, onlyErrors, page))
  const types = useQuery(unitTypesQuery(project.id)).data?.items ?? []
  const fixes = useRegisterFixes(jobId)
  const c = counts.data
  const readAs = readAsLine(rows.data?.items ?? [])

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
          {c ? stripLine(c) : <Skeleton className="inline-block h-3.5 w-72 align-middle" />}
        </p>
        {readAs && <p className="text-muted-foreground text-xs">{readAs}</p>}
        <RoundingNote phone={phone} />
      </div>
      {c && (
        <GroupBanners
          groups={c.groups}
          projectName={project.name}
          areas={project.areas}
          types={types}
          fixes={fixes}
          collapsible={phone}
        />
      )}
      {/* Off while nothing needs fixing (kept in place so the page doesn't jump). */}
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
          {REGISTER_COPY.onlyErrors}
        </label>
      </div>
      <p role="alert" className="text-status-amber-fg text-sm empty:hidden">
        {fixes.problem ?? ''}
      </p>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: focus bookkeeping only, nothing to operate. */}
      <div
        aria-busy={rows.isFetching || undefined}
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
            <div role="alert" className="flex items-center gap-3 text-sm">
              <span className="text-destructive">{apiErrorMessage(rows.error)}</span>
              <button
                type="button"
                onClick={() => void rows.refetch()}
                className="font-semibold text-link underline-offset-4 hover:underline"
              >
                Try again
              </button>
            </div>
          ) : (
            <div aria-hidden className="flex flex-col gap-2">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </div>
          )
        ) : rows.data.items.length === 0 ? (
          <p className="rounded-lg border bg-card px-4 py-6 text-center text-muted-foreground text-sm">
            {onlyErrors ? 'Nothing needs fixing.' : 'No rows to show.'}
          </p>
        ) : phone ? (
          <RegisterCards rows={rows.data.items} areas={project.areas} fixes={fixes} />
        ) : (
          <RegisterTable rows={rows.data.items} areas={project.areas} fixes={fixes} />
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
    </section>
  )
}
