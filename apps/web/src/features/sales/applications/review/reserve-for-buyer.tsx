import { useQuery } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import type { RefObject } from 'react'
import { Button } from '@/components/ui/button'
import { Sheet } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { ReserveForm } from '@/features/sales/reserve/reserve-form'
import { unitQuery } from '@/features/sales/units/units-queries'
import { SheetFrame } from '@/features/team/sheet-frame'

type Props = {
  open: boolean
  unit: { id: string; number: string }
  buyer: { id: string; name: string }
  onClose: () => void
  returnFocus: RefObject<HTMLButtonElement | null>
}

/**
 * **Reserve A-14** from the done panel: the unit sheet's Reserve form, with the new buyer already
 * picked. Reserved, the unit's page opens with its hold.
 */
export function ReserveForBuyer({ open, unit, buyer, onClose, returnFocus }: Props) {
  const router = useRouter()
  const query = useQuery({ ...unitQuery(unit.id), enabled: open })
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetFrame
        title={`Reserve ${unit.number}`}
        description={`Hold it for ${buyer.name} while they arrange the deposit.`}
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          returnFocus.current?.focus()
        }}
      >
        <div className="flex flex-col gap-3">
          {query.isError ? (
            <div className="flex flex-col items-start gap-2">
              <p role="alert" className="text-[13px] text-muted-foreground">
                This unit couldn't load. Check your connection and try again.
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void query.refetch()}
                className="max-md:h-11"
              >
                Try again
              </Button>
            </div>
          ) : !query.data ? (
            <Skeleton aria-hidden className="h-64 w-full rounded-[10px]" />
          ) : (
            <>
              <p className="text-[13px] text-muted-foreground">
                {query.data.project.name} · {query.data.type.name}
              </p>
              <ReserveForm
                unit={query.data}
                buyer={buyer}
                onDone={onClose}
                onReserved={() =>
                  void router.navigate({
                    to: '/sales/units/$unitId',
                    params: { unitId: unit.id },
                    replace: true,
                  })
                }
              />
            </>
          )}
        </div>
      </SheetFrame>
    </Sheet>
  )
}
