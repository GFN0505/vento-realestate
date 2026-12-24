import { createFileRoute } from '@tanstack/react-router'
import { securityQuery, sessionsQuery } from '@vento/ui/account/security-queries'
import { MyAccountPage } from '@/features/console/account/my-account-page'
import { ConsolePageError } from '@/features/console/shell/console-route-error'
import { orpc } from '@/lib/orpc'

export const Route = createFileRoute('/console/account')({
  codeSplitGroupings: [['loader', 'component', 'errorComponent']],
  // Personal procedures (`account.*`), not the console's: they need no console window.
  loader: ({ context: { queryClient } }) => {
    void queryClient.prefetchQuery(sessionsQuery(orpc))
    return queryClient.prefetchQuery(securityQuery(orpc))
  },
  component: MyAccountPage,
  errorComponent: ConsolePageError,
})
