import { createFileRoute } from '@tanstack/react-router'
import { loadConsoleData } from '@/features/console/load'
import { PaystackPage } from '@/features/console/payments/paystack-page'
import { paystackStopsQuery, paystackSwitchesQuery } from '@/features/console/payments/queries'
import { ConsolePageError } from '@/features/console/shell/console-route-error'
import { validatePaymentsSearch } from './-search'

export const Route = createFileRoute('/console/payments/')({
  codeSplitGroupings: [['loader', 'component', 'errorComponent']],
  validateSearch: validatePaymentsSearch,
  loaderDeps: ({ search }) => search,
  loader: ({ context: { queryClient }, deps }) =>
    loadConsoleData(queryClient, [paystackSwitchesQuery(), paystackStopsQuery(deps.page ?? 1)]),
  component: PaystackPage,
  errorComponent: ConsolePageError,
})
