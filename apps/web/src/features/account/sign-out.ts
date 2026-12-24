import type { QueryClient } from '@tanstack/react-query'
import type { Me } from '@vento/shared'
import { authClient } from '@vento/ui/account/auth-client'
import { resetForNewSession } from '@vento/ui/account/me-query'
import { removeByPrefix } from '@vento/ui/lib/storage'
import { clearPreview } from '@/features/preview/preview-role'
import { clearRecentPages } from '@/features/shell/recent-pages'
import { orpc } from '@/lib/orpc'
import { forgetTabOrganization } from '@/lib/tab-organization'

/**
 * Site diary (decision 0031): the cached setup and the offline-start snapshot go whatever
 * happens, even if `me` isn't cached or the sign-out request fails. Entries not yet synced stay
 * on the phone for this person's next sign-in.
 */
export const forgetDiaryOfflineStart = () =>
  import('@/features/site-diary/setup/setup-cache')
    .then((m) => m.forgetOfflineStart())
    .catch(() => {})

// Kept apart from api.ts so the route guards don't pull the Better Auth client into the entry.
export async function signOut(queryClient: QueryClient) {
  const me = queryClient.getQueryData<Me>(orpc.account.me.queryKey())
  try {
    await authClient.signOut()
    // Office PCs are shared: page titles and entity choices shouldn't outlive the session.
    if (me) clearRecentPages(me.user.id)
    removeByPrefix('vento-entity:')
    // Land & title memory (last parcel filed into, last lawyer, Add parcel's state and company).
    removeByPrefix('vento:land:')
    // The diary form's memory (last project and area).
    removeByPrefix('vento:diary:')
    // Record receipt's last account (ids only).
    removeByPrefix('vento:finance:')
    clearPreview()
    forgetTabOrganization()
    resetForNewSession(queryClient)
  } finally {
    await forgetDiaryOfflineStart()
  }
}
