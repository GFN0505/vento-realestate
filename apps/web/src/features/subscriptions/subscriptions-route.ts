import { getRouteApi } from '@tanstack/react-router'

/** The one subscriptions route: `/sales/subscriptions` (no id) and `/sales/subscriptions/<id>`. */
export const subscriptionsRoute = getRouteApi('/_app/_shell/sales/subscriptions/{-$subscriptionId}')
