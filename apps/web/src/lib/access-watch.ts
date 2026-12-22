import { hashKey, type QueryClient } from '@tanstack/react-query'
import type { Me } from '@vento/shared'
import { orpc } from '@/lib/orpc'

/** What decides which records this person may read: organization, role, permissions, limits. */
function accessOf(me: Me | undefined): string | null {
  if (!me?.member) return null
  const { role, permissions, entityIds, projectIds } = me.member
  return JSON.stringify([me.organization?.id, role.id, permissions, entityIds, projectIds])
}

/**
 * Security review S1: when a fresh `me` shows this person's access changed (a role, its
 * permissions, a company or project limit), cached Projects reads (BoQ, budgets, rates, lists)
 * made under the old access are dropped, and the ones on screen read again under the new one.
 */
export function watchAccess(client: QueryClient): void {
  const meHash = hashKey(orpc.account.me.queryKey())
  let last: string | null = null
  client.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.query.queryHash !== meHash) return
    const next = accessOf(event.query.state.data as Me | undefined)
    if (next === null) return
    const changed = last !== null && next !== last
    last = next
    if (changed) void client.resetQueries({ queryKey: orpc.projects.key() })
  })
}
