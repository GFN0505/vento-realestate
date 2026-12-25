import { createFileRoute } from '@tanstack/react-router'
import { accountActivityQuery } from '@/features/dashboard/queries'
import { loadConsoleData } from '@/features/load'
import { OrganizationPage } from '@/features/organizations/organization-page'
import {
  featuresQuery,
  organizationActivityQuery,
  organizationQuery,
} from '@/features/organizations/queries'
import { plansQuery } from '@/features/plans/queries'
import { ConsolePageError } from '@/features/shell/console-route-error'
import { isOrganizationId, validateOrganizationSearch } from './-search'

export const Route = createFileRoute('/_console/organizations/$organizationId')({
  codeSplitGroupings: [['loader', 'component', 'errorComponent']],
  validateSearch: validateOrganizationSearch,
  // Opening a sheet or filtering features never reloads the page's data.
  loader: ({ context: { queryClient }, params: { organizationId: id } }) =>
    isOrganizationId(id) &&
    loadConsoleData(queryClient, [
      organizationQuery(id),
      featuresQuery(id),
      organizationActivityQuery(id),
      accountActivityQuery(id),
      // Change plan and Start trial open on their options, not a skeleton.
      plansQuery(),
    ]),
  component: OrganizationPage,
  errorComponent: ConsolePageError,
})
