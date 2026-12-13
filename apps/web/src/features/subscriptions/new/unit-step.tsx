import { moneyText, type SubscriptionDraft } from '@vento/shared'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { PickList } from '@/features/sales/reserve/pick-list'
import { listLine } from './flow-words'
import { useUnitPicker } from './use-pickers'

type Props = {
  unitId: string | undefined
  d: SubscriptionDraft | undefined
  loading: boolean
  projectId: string | undefined
  onPick: (unitId: string | undefined) => void
  blocked: string | null
  error?: string
}

/** Unit: filled from a tile; otherwise search the available units. "Change unit" picks again. */
export function UnitStep({ unitId, d, loading, projectId, onPick, blocked, error }: Props) {
  const picker = useUnitPicker(projectId)
  if (unitId && (loading || !d)) return <Skeleton aria-hidden className="h-24 rounded-[10px]" />
  if (unitId && d) {
    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1 rounded-[10px] border bg-card px-4 py-3.5">
          <span className="font-semibold">
            Unit {d.unit.number} · {d.unit.typeName}
          </span>
          <span className="text-[13px] text-muted-foreground">
            {d.unit.projectName} · {d.unit.entityName}
          </span>
          {d.listPrice && (
            <span className="text-[13px]">
              <span className="font-semibold tabular-nums">{moneyText(d.listPrice, 'NGN')}</span>
              <span className="text-muted-foreground"> · {listLine(d)}</span>
            </span>
          )}
        </div>
        {blocked && (
          <p role="alert" className="text-[13px] text-destructive">
            {blocked}
          </p>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => onPick(undefined)}
          className="self-start max-md:h-11"
        >
          Change unit
        </Button>
      </div>
    )
  }
  return (
    <PickList
      label="Unit"
      placeholder="Unit number, like A-14"
      text={picker.text}
      onText={picker.setText}
      options={picker.options}
      picked={unitId}
      onPick={onPick}
      searching={picker.searching}
      none="No units match. Only available units are listed."
      error={error}
    />
  )
}
