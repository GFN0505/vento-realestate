import { hashKey, type QueryClient } from '@tanstack/react-query'
import type { Me } from '@vento/shared'
import { meQuery } from '@/features/account/api'
import { addsDiaryEntries, deviceUser, endsSession, usesSiteDiary } from '@/lib/site-diary-device'

// Loaded after the first render (main.tsx). Watches `me`: for members who use the site diary it
// starts the outbox runner; for those who add entries it also keeps the offline-start snapshot
// and registers the service worker (decision 0031). Everyone else downloads nothing more, unless
// this phone holds someone's offline start that must go: a 401 or 403 from `me` deletes it, and
// a fresh `me` for anyone else deletes theirs.

const forget = (which: (m: typeof import('./setup/setup-cache')) => Promise<void>) =>
  void import('./setup/setup-cache').then(which).catch(() => {})

const noop = () => {}

async function keepSnapshot(me: Me) {
  const [{ sessionExpiry }, { saveSnapshot }] = await Promise.all([
    import('./offline/session-expiry'),
    import('./offline/session-snapshot'),
  ])
  const expiresAt = await sessionExpiry(me.user.id)
  if (expiresAt) await saveSnapshot(me, expiresAt)
}

export function bootSiteDiary(queryClient: QueryClient) {
  const key = meQuery().queryKey
  const hash = hashKey(key)
  let seen = -1

  function check() {
    const state = queryClient.getQueryState<Me>(key)
    if (state?.status === 'error' && endsSession(state.error)) {
      if (deviceUser() !== null) forget((m) => m.forgetOfflineStart())
      return
    }
    const me = state?.data
    // updatedAt 0: the snapshot itself, standing in offline; nothing new to learn from it.
    const fresh = me !== undefined && state !== undefined && state.dataUpdatedAt > 0
    if (fresh && state.dataUpdatedAt !== seen) {
      const kept = deviceUser()
      if (kept !== null && kept !== me.user.id) forget((m) => m.forgetOtherPeople(me.user.id))
    }
    if (!me || !usesSiteDiary(me)) {
      if (seen !== -1) void import('./runtime').then((m) => m.stopRuntime())
      seen = -1
      return
    }
    if (state?.dataUpdatedAt === seen) return
    seen = state?.dataUpdatedAt ?? -1
    const organization = me.organization
    if (!organization) return
    const owner = { userId: me.user.id, organizationId: organization.id }
    void import('./runtime').then((m) => m.startRuntime(owner), noop)
    if (!addsDiaryEntries(me)) return
    if (fresh) void keepSnapshot(me).catch(() => {})
    void import('./sw-register').then((m) => m.registerServiceWorker(), noop)
  }

  check()
  queryClient.getQueryCache().subscribe((event) => {
    if (event.query.queryHash === hash) check()
  })
}
