import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import { LazyAddUnits } from './bulk/add-units-lazy'
import { LazyPriceSheet } from './price-sheet/price-sheet-lazy'
import type { ProjectUnitsTabProps } from './project-units-tab-lazy'
import { canImportSales, seesImportHistory } from './register-import/register-access'
import { ImportFromExcel, UnitsImportMenu } from './register-import/register-entry'
import { LazyRegisterHistory } from './register-import/register-history'
import { LazyEditUnitSheet, LazyUnitSheet } from './unit/unit-sheet-lazy'
import { AddUnitsButton } from './units/add-units-button'
import { PriceSheetButton } from './units/price-sheet-button'
import { ProjectGrid } from './units/project-grid'

const link =
  'rounded-sm font-semibold text-[13px] text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:py-3'

/**
 * Units on a project (pattern, Sales slice 1): the same grid as Sales → Units for this project,
 * **Price sheet** (slice 3), **Add units**, a link to its price lists, and Land's banner when the
 * land blocks sales. Slice 5: ⋯ **Import sales register** and **Import history**, and **Import
 * from Excel** beside Add units while the project has no units.
 */
export function ProjectUnitsTab({ project, search, address }: ProjectUnitsTabProps) {
  const access = useEffectiveAccess()
  const canAdd = can(access.permissions, 'sales', 'create') && project.readOnly === null
  const [page, setPage] = useState(1)
  const canImport = canImportSales(access) && project.readOnly === null
  const history = seesImportHistory(access)
  const add =
    canAdd || canImport ? (
      <div className="flex flex-wrap justify-center gap-2">
        {canAdd && <AddUnitsButton onClick={address.openAddUnits} />}
        {canImport && <ImportFromExcel projectId={project.id} />}
      </div>
    ) : null
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4">
          <Link
            to="/sales/units"
            search={{ project: project.id }}
            preload="intent"
            className={link}
          >
            Open in Sales
          </Link>
          <Link
            to="/sales/price-lists"
            search={{ project: project.id }}
            preload="intent"
            className={link}
          >
            Price lists
          </Link>
        </div>
        <div className="flex items-center gap-2">
          {project.units && <PriceSheetButton onClick={address.openPriceSheet} />}
          {project.units && canAdd && (
            <AddUnitsButton onClick={address.openAddUnits} className="max-md:hidden" />
          )}
          <UnitsImportMenu
            projectId={project.id}
            canImport={canImport}
            onHistory={history ? address.openUnitsImports : null}
          />
        </div>
      </div>
      <ProjectGrid
        projectId={project.id}
        page={page}
        type={undefined}
        status={undefined}
        selectedId={search.unit}
        onOpen={address.openUnit}
        onPage={setPage}
        addAction={add}
      />
      <LazyUnitSheet
        unitId={search.units ? undefined : search.unit}
        onClose={address.closeUnit}
        onEdit={address.editUnit}
      />
      <LazyEditUnitSheet
        unitId={search.units === 'edit' ? search.unit : undefined}
        onClose={address.closeEditUnit}
      />
      <LazyPriceSheet
        open={search.units === 'price-sheet'}
        projectId={project.id}
        onClose={address.closeUnitsSheet}
      />
      <LazyAddUnits
        open={search.units === 'add'}
        projectId={project.id}
        onClose={address.closeUnitsSheet}
      />
      {history && (
        <LazyRegisterHistory
          projectId={project.id}
          open={search.units === 'imports'}
          onClose={address.closeUnitsSheet}
          canUndo={canImportSales(access)}
        />
      )}
    </div>
  )
}
