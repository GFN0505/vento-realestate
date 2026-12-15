import { useQuery } from '@tanstack/react-query'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { orpc } from '@/lib/orpc'
import { can } from '@/lib/permissions'

/**
 * Whether automatic reminders are on, for Log call's "Automatic reminders pause until 20 Dec".
 * Only Finance view may read the switch, so for everyone else this stays false and the line
 * isn't shown (never a guess).
 */
export function useRemindersOn(): boolean {
  const allowed = can(useEffectiveAccess().permissions, 'finance', 'view')
  const settings = useQuery({
    ...orpc.finance.settings.get.queryOptions({ input: {}, staleTime: 60_000, retry: 1 }),
    enabled: allowed,
  })
  return allowed && settings.data?.remindersOn === true
}
