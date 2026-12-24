import { createFileRoute, notFound } from '@tanstack/react-router'
import { isUuid } from '@vento/ui/lib/search-params'
import { UnitRoute } from '@/features/sales/unit/unit-door'
import { unitQuery } from '@/features/sales/units/units-queries'

// A unit's page (board UnitDetail, slice 1 parts): facts, price history and activity.
export const Route = createFileRoute('/_app/_shell/sales/units_/$unitId')({
  codeSplitGroupings: [['loader', 'component']],
  loader: ({ context: { queryClient }, params }) => {
    if (!isUuid(params.unitId)) throw notFound()
    void queryClient.prefetchQuery(unitQuery(params.unitId))
  },
  component: UnitRoute,
})
