import { createFileRoute } from '@tanstack/react-router'
import { securityQuery, sessionsQuery } from '@vento/ui/account/security-queries'
import { validateSecuritySearch } from '@vento/ui/account/security-search'
import { useCallback } from 'react'
import { SecurityPage } from '@/features/security/security-page'
import { orpc } from '@/lib/orpc'

export const Route = createFileRoute('/_app/_shell/settings/security')({
  // Your account is the same in every company: the company switcher hides (spec). Personal, so
  // no module and no guard: everyone can open it, whatever their role (3d).
  staticData: { orgWide: true },
  validateSearch: validateSecuritySearch,
  loader: ({ context: { queryClient } }) => {
    // In parallel, never awaited one after the other; each card fails and retries on its own.
    void queryClient.prefetchQuery(sessionsQuery(orpc))
    return queryClient.prefetchQuery(securityQuery(orpc))
  },
  component: SecurityRoute,
})

function SecurityRoute() {
  const { do: intent } = Route.useSearch()
  const navigate = Route.useNavigate()
  const clear = useCallback(() => void navigate({ search: {}, replace: true }), [navigate])
  return <SecurityPage intent={intent} onIntentHandled={clear} />
}
