import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Sheet } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { useUnitPicker } from '@/features/subscriptions/new/use-pickers'
import { SheetFrame } from '@/features/team/sheet-frame'
import { focusOnOpen } from '@/features/vendors/open-focus'
import { unitQuery } from '../units/units-queries'
import { PickList } from './pick-list'
import { ReserveForm } from './reserve-form'
import type { ReserveSheetProps } from './reserve-sheet-lazy'

/**
 * Reserve a unit from ⌘K (PR 6 review): pick one of the available units (the shell's project, or
 * all), then the same Reserve form as on the unit. Reserved, the unit opens with its hold.
 */
export function ReserveSheet({ open, projectId, onClose, onReserved }: ReserveSheetProps) {
  const [unitId, setUnitId] = useState<string>()
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetFrame
        onOpenAutoFocus={focusOnOpen('input[type="search"]')}
        title="Reserve a unit"
        description="Hold an available unit for a buyer while they arrange the deposit."
      >
        {unitId ? (
          <Picked
            unitId={unitId}
            onBack={() => setUnitId(undefined)}
            onDone={() => onReserved(unitId)}
          />
        ) : (
          <UnitPick projectId={projectId} onPick={setUnitId} />
        )}
      </SheetFrame>
    </Sheet>
  )
}

function UnitPick({ projectId, onPick }: { projectId?: string; onPick: (id: string) => void }) {
  const picker = useUnitPicker(projectId)
  return (
    <PickList
      label="Unit"
      placeholder="Unit number, like A-14"
      text={picker.text}
      onText={picker.setText}
      options={picker.options}
      picked={undefined}
      onPick={onPick}
      searching={picker.searching}
      none="No units match. Only available units are listed."
    />
  )
}

function Picked({
  unitId,
  onBack,
  onDone,
}: {
  unitId: string
  onBack: () => void
  onDone: () => void
}) {
  const unit = useQuery(unitQuery(unitId))
  if (unit.isError) {
    return (
      <div className="flex flex-col items-start gap-2">
        <p role="alert" className="text-[13px] text-muted-foreground">
          This unit couldn't load. Check your connection and try again.
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void unit.refetch()}
          className="max-md:h-11"
        >
          Try again
        </Button>
      </div>
    )
  }
  if (!unit.data) return <Skeleton aria-hidden className="h-64 w-full rounded-[10px]" />
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] text-muted-foreground">
        {unit.data.project.name} · {unit.data.type.name}
      </p>
      <ReserveForm unit={unit.data} onDone={onBack} onReserved={onDone} />
    </div>
  )
}
