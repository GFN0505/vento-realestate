import { getRouteApi } from '@tanstack/react-router'

/** The one applications route: `/sales/applications` (the review at `/<id>` comes in PR 5). */
export const applicationsRoute = getRouteApi('/_app/_shell/sales/applications/{-$applicationId}')
