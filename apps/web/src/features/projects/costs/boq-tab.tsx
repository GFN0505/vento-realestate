import { useQuery } from '@tanstack/react-query'
import { BOQ_PAGE_SIZE } from '@vento/shared'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { cn } from '@vento/ui/lib/utils'
import { useEffect } from 'react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { TeamPagination } from '@/features/team/team-pagination'
import { BoqCards } from './boq-cards'
import { BoqMenu } from './boq-menu'
import { AddItemButton, BoqEmpty, BoqFilteredEmpty, CostsError, ImportBoqLink } from './boq-states'
import { BoqSummary } from './boq-summary'
import { BoqTable } from './boq-table'
import { BoqToolbar } from './boq-toolbar'
import { boqListQuery } from './costs-queries'
import { CostsSkeleton } from './costs-skeleton'
import type { CostsTabProps } from './costs-tabs-lazy'
import { COSTS_COPY } from './costs-words'
import { LazyImportHistory } from './import/boq-history'
import { LazyItemSheet, preloadItemSheet } from './item-sheet-lazy'
import { groupPending, NO_PENDING } from './pending-groups'
import { PendingStrip } from './pending-strip'

/**
 * A project's BoQ (board ProjectDetail, BoQ table; plan §9): the summary strip, the phase chips
 * and search, then the items in phase order, 50 a page from the server. Add item and a row's
 * sheet for those who may change it; read-only otherwise, and while the project is archived.
 */
export function BoqTab({ project, search, address, canAdd, canEdit }: CostsTabProps) {
  const phone = useMediaQuery(PHONE_QUERY)
  const page = search.listPage ?? 1
  // A chip for a phase this project doesn't have (an old link) is dropped, not a NOT_FOUND.
  const phaseId = project.phases.some((p) => p.id === search.phase) ? search.phase : undefined
  const input = { projectId: project.id, phaseId, search: search.q, page }
  const list = useQuery(boqListQuery(input))
  const data = list.data
  const summary = data?.summary
  const add = canAdd ? () => address.openItem('new') : null
  const open = canEdit ? address.openItem : null
  const filtered = Boolean(phaseId || search.q)
  // Import needs Excel import in the plan as well as BoQ and budget (question 4).
  const imports = useEffectiveAccess().features.has('platform.import')
  const importTo = imports && canAdd ? project.id : null
  const last = data ? Math.max(1, Math.ceil(data.total / BOQ_PAGE_SIZE)) : 1
  const pending = data ? groupPending(data.summary.pending, data.items, phaseId) : NO_PENDING
  const phaseOf = (id: string) => project.phases.find((p) => p.id === id)?.phase
  // Past the 50 the BoQ lists; counted in the strip above the table (unfiltered only).
  const more = data && !phaseId ? data.summary.pendingTotal - data.summary.pending.length : 0
  // A page past the end (an old link, or removals emptied it) moves to the last page.
  useEffect(() => {
    if (data && !list.isPlaceholderData && page > last) address.listPage(last, true)
  }, [data, list.isPlaceholderData, page, last, address])

  if (list.isError && !data) {
    return (
      <CostsError
        message={COSTS_COPY.boqLoadError}
        onRetry={() => void list.refetch()}
        retrying={list.isFetching}
      />
    )
  }
  if (!data || !summary) return <CostsSkeleton tab="boq" />

  return (
    <section aria-label="BoQ" className="flex flex-col gap-4">
      {summary.itemCount === 0 && (
        <PendingStrip
          changes={pending.loose}
          projectId={project.id}
          phaseOf={phaseOf}
          more={more}
        />
      )}
      {summary.itemCount === 0 ? (
        // Phones: Import BoQ is the sticky bar's one primary, Add item a quiet second here.
        <BoqEmpty
          onAdd={phone && !importTo ? null : add}
          importTo={phone ? null : importTo}
          addQuiet={importTo !== null}
          menu={imports && <BoqMenu onHistory={address.openImports} />}
        />
      ) : (
        <>
          <BoqSummary
            summary={summary}
            actions={
              (importTo || (add && !phone) || imports) && (
                <>
                  {importTo && (
                    // A BoQ with items: adding by hand is the everyday action (UI review polish).
                    <ImportBoqLink projectId={importTo} variant="outline" />
                  )}
                  {add && !phone && <AddItemButton onClick={add} />}
                  {imports && <BoqMenu onHistory={address.openImports} />}
                </>
              )
            }
          />
          <BoqToolbar
            summary={summary}
            phaseId={phaseId}
            q={search.q}
            onFilter={address.boqFilter}
          />
          <PendingStrip
            changes={pending.loose}
            projectId={project.id}
            phaseOf={phaseOf}
            more={more}
          />
          <div
            aria-busy={list.isFetching || undefined}
            className={cn(
              'flex flex-col gap-4 transition-opacity duration-150',
              list.isPlaceholderData && list.isFetching && 'opacity-60',
            )}
          >
            {data.items.length === 0 ? (
              filtered ? (
                <BoqFilteredEmpty
                  onClear={() => address.boqFilter({ phase: undefined, q: undefined })}
                />
              ) : null
            ) : phone ? (
              <BoqCards
                items={data.items}
                summary={summary}
                pending={pending}
                projectId={project.id}
                onOpen={open}
                onIntent={preloadItemSheet}
              />
            ) : (
              <BoqTable
                items={data.items}
                summary={summary}
                pending={pending}
                projectId={project.id}
                onOpen={open}
                onIntent={preloadItemSheet}
              />
            )}
            <TeamPagination
              page={page}
              pageSize={BOQ_PAGE_SIZE}
              total={data.total}
              onPage={address.listPage}
            />
          </div>
        </>
      )}
      {imports && (
        <LazyImportHistory
          projectId={project.id}
          open={search.imports === true}
          onClose={address.closeImports}
          canUndo={canEdit}
        />
      )}
      <LazyItemSheet
        project={project}
        item={(search.item === 'new' ? canAdd : canEdit) ? search.item : undefined}
        defaultPhaseId={phaseId}
        canEdit={canEdit}
        pending={summary.pending}
        onClose={address.closeItem}
      />
    </section>
  )
}
