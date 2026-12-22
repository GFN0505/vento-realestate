import { getRouteApi } from '@tanstack/react-router'

/** The one vendors route: `/vendors` (no id) and `/vendors/<id>`. */
export const vendorsRoute = getRouteApi('/_app/_shell/vendors/{-$vendorId}')
