import type { QueryClient } from '@tanstack/react-query'
import type { Me } from '@vento/shared'
import { meQuery } from '@/features/account/api'
import { deviceUser, OfflineSignInNeeded } from '@/lib/site-diary-device'
import { forgetOfflineStart } from '../setup/setup-cache'
import { loadSnapshot } from './session-snapshot'

// The offline start (decision 0031). `_app` loads this only when `me` failed at the network
// level on the diary form's address: the last session's snapshot stands in for `me`, marked
// stale so the real one replaces it as soon as the connection is back. No snapshot (never
// opened online, or signed out since): today's offline page. A snapshot past its session's
// expiry is deleted and the offline page asks the person to sign in.

export async function offlineMe(queryClient: QueryClient, now = Date.now()): Promise<Me | null> {
  const record = await loadSnapshot().catch(() => undefined)
  if (!record) return null
  // Both keys must name the same person (the phone's marker is cleared with any 401 or 403).
  const known = record.me.user.id === deviceUser()
  const expiry = Date.parse(record.expiresAt ?? '')
  if (!known || Number.isNaN(expiry) || expiry <= now) {
    await forgetOfflineStart().catch(() => {})
    throw new OfflineSignInNeeded()
  }
  queryClient.setQueryData(meQuery().queryKey, record.me, { updatedAt: 0 })
  return record.me
}
