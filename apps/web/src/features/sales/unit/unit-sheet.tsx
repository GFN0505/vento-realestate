import { useQuery } from '@tanstack/react-query'
import type { UnitDetail } from '@vento/shared'
import { useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Sheet } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { canViewModule } from '@/features/shell/nav'
import { SheetFrame } from '@/features/team/sheet-frame'
import { UnitSaleSection } from '../reserve/unit-sale-section'
import { sqm } from '../units/unit-words'
import { unitQuery } from '../units/units-queries'
import { UnitActionsBar } from './unit-actions-bar'
import { ListPrice, SaleBlockers } from './unit-facts'
import type { UnitSheetProps } from './unit-sheet-lazy'
import { UnitStatusBadge } from './unit-status-badge'

/** "3-bed terrace · 180 m² · Block A". */
export const unitLine = (u: Pick<UnitDetail, 'type' | 'sizeSqm' | 'area'>) =>
  [u.type.name, sqm(u.sizeSqm), u.area?.name].filter(Boolean).join(' · ')

/**
 * The unit sheet (board Sales, aside): status, type and size, list price, what blocks a sale, and
 * **Release for sale** / **Hold back**, **Edit**, ⋯ Archive and **Open unit**. The sale: Reserve, Start
 * subscription, the hold or the subscription. Full screen on phones.
 */
export function UnitSheet({ unitId, onClose, onEdit, showProject }: UnitSheetProps) {
  const query = useQuery({ ...unitQuery(unitId ?? ''), enabled: Boolean(unitId) })
  const unit = query.data
  // Opened from the address, not a Radix trigger: on close, focus goes back to the unit's tile
  // (or row) by hand, so Esc leaves a keyboard user where they were.
  const last = useRef(unitId)
  if (unitId) last.current = unitId
  return (
    <Sheet open={Boolean(unitId)} onOpenChange={(open) => !open && onClose()}>
      <SheetFrame
        onCloseAutoFocus={(event) => {
          const tile = document.querySelector<HTMLElement>(`[data-unit-id="${last.current}"]`)
          if (!tile) return
          event.preventDefault()
          tile.focus()
        }}
        title={unit ? `Unit ${unit.number}` : 'Unit'}
        description={unit ? <UnitDescription unit={unit} showProject={showProject} /> : undefined}
        footer={unit ? <UnitActionsBar unit={unit} onEdit={onEdit} openLink /> : undefined}
      >
        {unit ? (
          <UnitSheetBody unit={unit} />
        ) : query.isError ? (
          <div className="flex flex-col items-start gap-2">
            <p role="alert" className="text-[13px] text-muted-foreground">
              This unit couldn't load. Check your connection and try again.
            </p>
            <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
              Try again
            </Button>
          </div>
        ) : (
          <div aria-hidden className="flex flex-col gap-3">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-20 w-full rounded-[10px]" />
          </div>
        )}
      </SheetFrame>
    </Sheet>
  )
}

function UnitDescription({ unit, showProject }: { unit: UnitDetail; showProject?: boolean }) {
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <UnitStatusBadge unit={unit} />
      <span>{unitLine(unit)}</span>
      {showProject && <span className="w-full">{unit.project.name}</span>}
    </span>
  )
}

function UnitSheetBody({ unit }: { unit: UnitDetail }) {
  const canViewLand = canViewModule(useEffectiveAccess(), 'land')
  return (
    <>
      {unit.readOnly && (
        <p
          role="status"
          className="rounded-[10px] border bg-muted/50 px-3.5 py-3 text-[13px] text-muted-foreground"
        >
          {unit.readOnly === 'archived'
            ? 'This unit is archived. Restore it to sell or change it.'
            : 'Its project or company is archived. It can be read, not changed.'}
        </p>
      )}
      <ListPrice unit={unit} />
      <SaleBlockers unit={unit} canViewLand={canViewLand} />
      <UnitSaleSection unit={unit} />
      {unit.status === 'not_released' && !unit.readOnly && (
        <p className="text-[13px] text-muted-foreground">
          Not released. It isn't offered for sale until it's released.
        </p>
      )}
      {/* A hold or a sale already says why it can't be held back. */}
      {unit.refusals.holdBack && unit.status !== 'not_released' && !unit.hold && !unit.sale && (
        <p className="text-[13px] text-muted-foreground">{unit.refusals.holdBack}</p>
      )}
      {unit.notes && (
        <div className="flex flex-col gap-1 text-[13px]">
          <span className="font-semibold text-muted-foreground text-xs">Notes</span>
          <p className="whitespace-pre-line">{unit.notes}</p>
        </div>
      )}
    </>
  )
}
