import { useQuery } from '@tanstack/react-query'
import { PageHeader } from '@vento/ui/components/page-header'
import { uuidParam } from '@vento/ui/lib/search-params'
import { cn } from '@vento/ui/lib/utils'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { useCurrentProject } from '@/features/projects/filter/use-current-project'
import { usePageTitle } from '@/features/shell/use-page-title'
import { can } from '@/lib/permissions'
import { LazyAddUnits } from '../bulk/add-units-lazy'
import { LazyPriceSheet } from '../price-sheet/price-sheet-lazy'
import { canImportSales, seesImportHistory } from '../register-import/register-access'
import { ImportFromExcel, UnitsImportMenu } from '../register-import/register-entry'
import { LazyRegisterHistory } from '../register-import/register-history'
import { LazyReserveSheet } from '../reserve/reserve-sheet-lazy'
import { LazyEditUnitSheet, LazyUnitSheet, LazyUnitTypesSheet } from '../unit/unit-sheet-lazy'
import { AddUnitsButton } from './add-units-button'
import { PriceSheetButton } from './price-sheet-button'
import { ProjectGrid } from './project-grid'
import { ProjectPicker } from './project-picker'
import { UNITS_COPY, unitsCount, unitsLine } from './unit-words'
import { UnitsListBody } from './units-list-body'
import { gridQuery, unitsListQuery, unitsPageInput } from './units-queries'
import { unitsRoute } from './units-route'
import { validateUnitsSearch } from './units-search'
import { UnitsToolbar, ViewToggle } from './units-toolbar'
import { useUnitsAddress } from './use-units-address'

/**
 * Sales → Units (boards Sales, SalesMobile, Units): one project's availability grid, or the list
 * across the viewer's projects. Under All projects the grid asks which project first (plan
 * question 12). Every sheet is in the address, so Back closes it.
 */
export function UnitsPage() {
  usePageTitle(UNITS_COPY.title, { module: 'sales' })
  const access = useEffectiveAccess()
  const canCreate = can(access.permissions, 'sales', 'create')
  const canEdit = can(access.permissions, 'sales', 'edit')
  const raw = unitsRoute.useSearch() as Record<string, unknown> & Shell
  const search = { ...validateUnitsSearch(raw), entity: raw.entity, project: raw.project }
  const address = useUnitsAddress()
  const projects = useCurrentProject()
  const projectId = uuidParam(search.project)
  const list = search.view === 'list'
  const grid = useQuery({
    ...gridQuery(projectId ?? '', search.page ?? 1),
    enabled: Boolean(projectId) && !list,
  })
  const listed = useQuery({ ...unitsListQuery(unitsPageInput(search)), enabled: list })
  const projectName = projects.project?.name
  // The same line in both views: "Victoria Gardens Phase 2 · 60 units · …" (UI review U6).
  const description = list
    ? listed.data &&
      (projectId && projectName
        ? `${projectName} · ${unitsCount(listed.data.total)}`
        : `${unitsCount(listed.data.total)}${projectId ? '' : ' across your projects'}`)
    : projectId
      ? grid.data && unitsLine(grid.data.project.name, grid.data.counts)
      : UNITS_COPY.pick
  const openAdd = () => address.openSheet('add')
  const showAdd = canCreate && (list || projectId !== undefined)
  const canImport = canImportSales(access) && !grid.data?.project.readOnly
  const history = seesImportHistory(access)
  // The grid's empty state: Add units, and Import from Excel for those who may import.
  const emptyGridAction =
    canCreate || canImport ? (
      <div className="flex flex-wrap justify-center gap-2">
        {canCreate && <AddUnitsButton onClick={openAdd} />}
        {canImport && projectId && <ImportFromExcel projectId={projectId} />}
      </div>
    ) : null

  return (
    <div className={cn('flex flex-col gap-5', showAdd && 'pb-24 md:pb-0')}>
      <PageHeader
        title={UNITS_COPY.title}
        description={
          description ?? (
            <Skeleton aria-hidden className="inline-block h-3.5 w-64 max-w-full align-middle" />
          )
        }
        // Phones: the toggle stays on the title row, so the first tiles come up sooner (U5).
        className="flex-nowrap items-start"
        actions={
          <>
            {(list || projectId) && (
              <ViewToggle
                list={list}
                onView={(l) => address.filter({ view: l ? 'list' : undefined, type: undefined })}
              />
            )}
            {projectId && <PriceSheetButton onClick={() => address.openSheet('price-sheet')} />}
            {showAdd && <AddUnitsButton onClick={openAdd} className="max-md:hidden" />}
            {projectId && (
              <UnitsImportMenu
                projectId={projectId}
                canImport={canImport}
                onHistory={history ? () => address.openSheet('imports') : null}
              />
            )}
          </>
        }
      />
      {(list || projectId) && (
        <UnitsToolbar
          search={search}
          address={address}
          types={!list && grid.data ? grid.data.types : null}
        />
      )}
      {list ? (
        <UnitsListBody
          search={search}
          address={address}
          query={listed}
          showProject={!projectId && projects.options.length !== 1}
          canEdit={canEdit}
          addAction={canCreate ? <AddUnitsButton onClick={openAdd} /> : null}
        />
      ) : projectId ? (
        <ProjectGrid
          projectId={projectId}
          page={search.page ?? 1}
          type={search.type}
          status={search.status === 'archived' ? undefined : search.status}
          selectedId={search.unit}
          onOpen={address.openUnit}
          onPage={address.page}
          addAction={emptyGridAction}
          onTypes={canEdit ? () => address.openSheet('types') : undefined}
        />
      ) : (
        <ProjectPicker
          addAction={canCreate ? <AddUnitsButton onClick={openAdd} /> : null}
          onList={() => address.filter({ view: 'list' })}
        />
      )}
      {showAdd && (
        <div className="fixed inset-x-0 bottom-(--tabbar-height) z-30 border-t bg-background/95 px-4 py-2 md:hidden">
          <AddUnitsButton onClick={openAdd} className="w-full shadow-lg" />
        </div>
      )}
      <LazyUnitSheet
        unitId={search.sheet ? undefined : search.unit}
        onClose={address.closeUnit}
        onEdit={address.editUnit}
        showProject={list && !projectId}
      />
      <LazyEditUnitSheet
        unitId={search.sheet === 'edit' ? search.unit : undefined}
        onClose={address.closeEdit}
      />
      <LazyUnitTypesSheet
        projectId={search.sheet === 'types' ? projectId : undefined}
        onClose={address.closeSheet}
      />
      <LazyPriceSheet
        open={search.sheet === 'price-sheet'}
        projectId={projectId}
        onClose={address.closeSheet}
      />
      <LazyReserveSheet
        open={search.sheet === 'reserve'}
        projectId={projectId}
        onClose={address.closeSheet}
        onReserved={address.openUnit}
      />
      {history && projectId && (
        <LazyRegisterHistory
          projectId={projectId}
          open={search.sheet === 'imports'}
          onClose={address.closeSheet}
          canUndo={canImportSales(access)}
        />
      )}
      <LazyAddUnits
        open={search.sheet === 'add'}
        projectId={projectId}
        onProject={(id) => projects.select(id)}
        onClose={address.closeSheet}
      />
    </div>
  )
}

type Shell = { entity?: string; project?: string }
