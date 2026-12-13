import { Link, useNavigate } from '@tanstack/react-router'
import type { UnitDetail } from '@vento/shared'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { preloadNewSubscription } from '@/features/subscriptions/new/new-subscription-lazy'
import { can } from '@/lib/permissions'
import { HoldPanel } from './hold-panel'
import { ReserveForm } from './reserve-form'

const link =
  'rounded-sm font-semibold text-link underline underline-offset-4 outline-hidden hover:decoration-2 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring'

/**
 * A unit's sale on its sheet and page: **Reserve** and **Start subscription** while it's free, the
 * hold while it's reserved (Start subscription only for whoever made it, or a sales approver),
 * and the subscription once it's on offer or sold.
 */
export function UnitSaleSection({ unit }: { unit: UnitDetail }) {
  const navigate = useNavigate()
  const access = useEffectiveAccess()
  const [reserving, setReserving] = useState(false)
  const creates = can(access.permissions, 'sales', 'create') && unit.readOnly === null
  if (unit.sale) {
    return (
      <p className="rounded-[10px] border bg-card px-4 py-3.5 text-[13px]">
        {unit.sale.status === 'offered' ? 'On offer to' : 'Sold to'} {unit.sale.buyerName} ·{' '}
        <Link
          to="/sales/subscriptions/{-$subscriptionId}"
          params={{ subscriptionId: unit.sale.id }}
          preload="intent"
          className={link}
        >
          {unit.sale.number}
        </Link>
      </p>
    )
  }
  const hold = unit.hold
  const free = unit.status === 'available' && !unit.blocked
  const start = () =>
    void navigate({
      to: '/sales/subscriptions/{-$subscriptionId}',
      params: { subscriptionId: undefined },
      search: (prev) => ({
        entity: prev.entity,
        project: prev.project,
        sheet: 'new',
        unit: unit.id,
        buyer: hold?.buyer.id,
      }),
    })
  return (
    <div className="flex flex-col gap-3">
      {hold && <HoldPanel hold={hold} />}
      {reserving && !hold ? (
        <ReserveForm unit={unit} onDone={() => setReserving(false)} />
      ) : (
        creates &&
        (free || hold) && (
          <div className="flex flex-wrap gap-2">
            {!hold && (
              <Button
                variant="outline"
                onClick={() => setReserving(true)}
                className="max-md:h-11 max-md:flex-1"
              >
                Reserve
              </Button>
            )}
            {(!hold || hold.can.subscribe) && (
              <Button
                onClick={start}
                onPointerEnter={preloadNewSubscription}
                onFocus={preloadNewSubscription}
                className="max-md:h-11 max-md:flex-1"
              >
                Start subscription
              </Button>
            )}
          </div>
        )
      )}
    </div>
  )
}
