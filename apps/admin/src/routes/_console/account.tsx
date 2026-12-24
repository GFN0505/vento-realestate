import { createFileRoute } from '@tanstack/react-router'
import { securityQuery, sessionsQuery } from '@vento/ui/account/security-queries'
import { MyAccountPage } from '@/features/account/my-account-page'
import { ConsolePageError } from '@/features/shell/console-route-error'
import { vento } from '@/lib/console-client'

export const Route = createFileRoute('/_console/account')({
  codeSplitGroupings: [['loader', 'component', 'errorComponent']],
  // Personal procedures (`account.*`), not the console's: they need no console window.
  loader: ({ context: { queryClient } }) => {
    void queryClient.prefetchQuery(sessionsQuery(vento.orpc))
    return queryClient.prefetchQuery(securityQuery(vento.orpc))
  },
  component: MyAccountPage,
  errorComponent: ConsolePageError,
})
