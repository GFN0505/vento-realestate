import { getRouteApi } from '@tanstack/react-router'

/** The one contacts route: `/contacts` (no id) and `/contacts/<id>`. */
export const contactsRoute = getRouteApi('/_app/_shell/contacts/{-$contactId}')
