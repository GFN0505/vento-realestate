import { useQuery } from '@tanstack/react-query'
import { getRouteApi, Link } from '@tanstack/react-router'
import type { UnitDetail } from '@vento/shared'
import { isNotFound } from '@vento/ui/lib/error-data'
import { formatDate } from '@vento/ui/lib/format'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ArrowLeftIcon } from 'lucide-react'
import { useState } from 'react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { canViewModule } from '@/features/shell/nav'
import { usePageTitle } from '@/features/shell/use-page-title'
import { UnitSaleSection } from '../reserve/unit-sale-section'
import { sqm } from '../units/unit-words'
import { unitQuery } from '../units/units-queries'
import { PriceHistory } from './price-history'
import { UnitActionsBar } from './unit-actions-bar'
import { UnitActivity } from './unit-activity'
import { ListPrice, SaleBlockers } from './unit-facts'
import { LazyEditUnitSheet } from './unit-sheet-lazy'
import { UnitStatusBadge } from './unit-status-badge'

const route = getRouteApi('/_app/_shell/sales/units_/$unitId')

/**
 * A unit (boards UnitDetail, UnitDetailMobile; slice 1 parts): its status and facts, what blocks a
 * sale, its price on every approved list, and its activity. Payments, documents, the buyer,
 * *Open on site plan* and *Transfer* arrive with later slices (spec departures).
 */
export function UnitPage() {
  const { unitId } = route.useParams()
  const query = useQuery(unitQuery(unitId))
  const unit = query.data
  const [editing, setEditing] = useState(false)
  usePageTitle(unit ? `Unit ${unit.number}` : 'Unit', {
    module: 'sales',
    recent: unit !== undefined,
  })

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
      <Link
        to="/sales/units"
        search={(prev) => ({
          entity: (prev as { entity?: string }).entity,
          project: unit?.project.id,
        })}
        preload="intent"
        className="inline-flex w-fit items-center gap-1 rounded-sm font-semibold text-[13px] text-muted-foreground outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11"
      >
        <ArrowLeftIcon aria-hidden className="size-4" />
        Units
      </Link>
      {query.isError && !unit ? (
        <div className="flex flex-col items-start gap-2 rounded-[10px] border bg-card px-4 py-5">
          <p role="alert" className="text-[13px] text-muted-foreground">
            {isNotFound(query.error)
              ? "This unit isn't here. It may be in a project you can't see."
              : "This unit couldn't load. Check your connection and try again."}
          </p>
          {!isNotFound(query.error) && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void query.refetch()}
              className="max-md:h-11"
            >
              Try again
            </Button>
          )}
        </div>
      ) : !unit ? (
        <div aria-hidden className="flex flex-col gap-4">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-24 w-full rounded-[10px]" />
          <Skeleton className="h-40 w-full rounded-[10px]" />
        </div>
      ) : (
        <LoadedUnit unit={unit} onEdit={() => setEditing(true)} />
      )}
      <LazyEditUnitSheet unitId={editing ? unitId : undefined} onClose={() => setEditing(false)} />
    </div>
  )
}

function LoadedUnit({ unit, onEdit }: { unit: UnitDetail; onEdit: () => void }) {
  const canViewLand = canViewModule(useEffectiveAccess(), 'land')
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1
            tabIndex={-1}
            className="flex flex-wrap items-center gap-2.5 font-heading font-semibold text-[22px] leading-tight tracking-[-0.02em] outline-hidden sm:text-2xl"
          >
            Unit {unit.number}
            <UnitStatusBadge unit={unit} />
          </h1>
          <p className="mt-1 text-[13px] text-muted-foreground">
            {unit.project.name}
            {unit.area && ` · ${unit.area.name}`}
          </p>
        </div>
        <UnitActionsBar unit={unit} onEdit={onEdit} />
      </div>
      {unit.readOnly && (
        <p
          role="status"
          className="rounded-[10px] border bg-muted/50 px-4 py-3 text-[13px] text-muted-foreground"
        >
          {unit.readOnly === 'archived'
            ? 'This unit is archived. Restore it to sell or change it.'
            : 'Its project or company is archived. It can be read, not changed.'}
        </p>
      )}
      <SaleBlockers unit={unit} canViewLand={canViewLand} />
      <ListPrice unit={unit} />
      <UnitSaleSection unit={unit} />
      {/* One slim line of facts under the price (UI review U7). */}
      <dl className="flex flex-wrap gap-x-5 gap-y-1.5 text-[13px]">
        {[
          ['Type', `${unit.type.name} · ${sqm(unit.sizeSqm)}`],
          ['Block', unit.area?.name ?? '—'],
          [
            'Current list',
            unit.currentList
              ? `${unit.currentList.name} · from ${formatDate(unit.currentList.effectiveFrom)}`
              : 'None approved yet',
          ],
          ['Added', `${formatDate(unit.createdAt)} by ${unit.createdBy.name}`],
        ].map(([label, value]) => (
          <div key={label} className="flex gap-1.5">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(16rem,20rem)]">
        <div className="flex min-w-0 flex-col gap-4">
          <PriceHistory unit={unit} />
          {unit.notes && (
            <section
              aria-labelledby="unit-notes"
              className="flex flex-col gap-1.5 rounded-[10px] border bg-card p-4 sm:p-5"
            >
              <h2 id="unit-notes" className="font-heading font-semibold text-[15px]">
                Notes
              </h2>
              <p className="whitespace-pre-line text-sm">{unit.notes}</p>
            </section>
          )}
        </div>
        <UnitActivity unitId={unit.id} />
      </div>
    </>
  )
}
