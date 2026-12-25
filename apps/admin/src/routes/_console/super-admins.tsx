import { createFileRoute } from '@tanstack/react-router'
import { loadConsoleData } from '@/features/load'
import { ConsolePageError } from '@/features/shell/console-route-error'
import { invitationsQuery, superAdminsQuery } from '@/features/super-admins/queries'
import { SuperAdminsPage } from '@/features/super-admins/super-admins-page'
import { validateSuperAdminsSearch } from './-search'

export const Route = createFileRoute('/_console/super-admins')({
  codeSplitGroupings: [['loader', 'component', 'errorComponent']],
  validateSearch: validateSuperAdminsSearch,
  loader: ({ context: { queryClient } }) =>
    loadConsoleData(queryClient, [superAdminsQuery(), invitationsQuery()]),
  component: SuperAdminsPage,
  errorComponent: ConsolePageError,
})
