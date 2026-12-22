import type { LiveKpi } from '@/features/shell/home-kpis'
import { OverdueTile } from './overdue-tile'
import { OffersWaitingTile, SalesBookedTile, SoldThisMonthTile } from './sale-tiles'
import type { SalesTileProps } from './sales-tile-shell'
import { UnitsAvailableTile } from './units-available-tile'

/** Home's live Sales numbers, picked inside the lazy chunk so Home's first load stays put. */
export function SalesTile({ live, ...props }: SalesTileProps & { live: LiveKpi }) {
  switch (live) {
    case 'sales_sold_month':
      return <SoldThisMonthTile {...props} />
    case 'sales_offers':
      return <OffersWaitingTile {...props} />
    case 'sales_booked':
      return <SalesBookedTile {...props} />
    case 'sales_overdue':
      return <OverdueTile {...props} />
    default:
      return <UnitsAvailableTile {...props} />
  }
}
