import { getRouteApi } from '@tanstack/react-router'

/** The one journals route: `/finance/accounting/journals` (no id) and `…/journals/<id>`. */
export const journalsRoute = getRouteApi('/_app/_shell/finance/accounting/journals/{-$entryId}')
