import type { QueryClient } from '@tanstack/react-query'
import { meQuery } from '@/features/account/api'
import { client } from '@/lib/orpc'
import { firstProjectAllowed } from './first-project-allowed'

/**
 * Where setup goes next (plan §8): the first-project step when the organization has Projects,
 * has no project yet and this person can create one; Home otherwise (and on any failure, so
 * nobody is stuck in setup).
 */
export async function afterSetupPath(
  queryClient: QueryClient,
): Promise<'/' | '/onboarding/project'> {
  try {
    const me = await queryClient.fetchQuery({ ...meQuery(), staleTime: 0 })
    if (!firstProjectAllowed(me)) return '/'
    const existing = await client.projects.options({ pageSize: 1 })
    return existing.total === 0 ? '/onboarding/project' : '/'
  } catch {
    return '/'
  }
}
