import { getRouteApi } from '@tanstack/react-router'

/** The one bills route: `/finance/bills`, `/finance/bills/new` and `/finance/bills/<id>`. */
export const billsRoute = getRouteApi('/_app/_shell/finance/bills/{-$billId}')
