import { getRouteApi } from '@tanstack/react-router'

/** The one purchase order route: `/purchase-orders/new` and `/purchase-orders/<id>`. */
export const poRoute = getRouteApi('/_app/_shell/purchase-orders/$poId')
