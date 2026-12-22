import { hashKey, type QueryClient } from '@tanstack/react-query'
import type { Me } from '@vento/shared'
import { meQuery } from '@/features/account/api'
import { orpc } from '@/lib/orpc'
import {
  deviceUser,
  endsSession,
  markQueued,
  receivesGoods,
  savesOnSite,
  usesOutbox,
  usesSiteDiary,
} from '@/lib/site-diary-device'

// Loaded after the first render (main.tsx). Watches `me`: for members who use the site diary or
// receive goods it starts the outbox runner; for those who add entries or receive goods it also
// keeps the offline-start snapshot and registers the service worker (decision 0031). Anyone with
// something still queued keeps the runner and chip until it's sent, refused or removed. Everyone
// else downloads nothing more, unless this phone holds an offline start that must go: a 401 or
// 403 from `me` deletes it, a fresh `me` for anyone else deletes theirs, and a fresh `me` that no
// longer saves on site deletes its own.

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

/** Nothing left in the outbox of someone who no longer uses it: the runner and marker go. */
async function settleQueuedOnly(userId: string) {
  const { countForUser } = await import('./outbox/outbox')
  const counts = await countForUser(userId)
  if (counts.diary + counts.goods > 0) return
  markQueued(null)
  const { stopRuntime } = await import('./runtime')
  stopRuntime()
}

/**
 * `reload` re-runs the open page's loaders (the router's invalidate), so a background sync of a
 * delivery refreshes what's left on the receive form, the PO page and Home.
 */
export function bootSiteDiary(queryClient: QueryClient, reload: () => void = noop) {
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
      // Access to the site forms ended: nobody may open them offline as this person any more.
      if (kept === me.user.id && !savesOnSite(me)) forget((m) => m.forgetOfflineStart())
    }
    if (!me || !usesOutbox(me)) {
      if (seen !== -1) void import('./runtime').then((m) => m.stopRuntime())
      seen = -1
      return
    }
    if (state?.dataUpdatedAt === seen) return
    seen = state?.dataUpdatedAt ?? -1
    const organization = me.organization
    if (!organization) return
    const owner = { userId: me.user.id, organizationId: organization.id }
    // Purchasing switched off answers NOT_FOUND on sync: `me` tells it from lost access.
    const purchasing = me.features.some((f) => f.key === 'projects.procurement')
    void import('./runtime').then((m) => {
      m.onGoodsSynced(() => {
        void queryClient.invalidateQueries({ queryKey: orpc.projects.key() })
        reload()
      })
      m.startRuntime(owner, purchasing)
    }, noop)
    if (!usesSiteDiary(me) && !receivesGoods(me)) void settleQueuedOnly(me.user.id).catch(noop)
    if (!savesOnSite(me)) return
    if (fresh) void keepSnapshot(me).catch(() => {})
    void import('./sw-register').then((m) => m.registerServiceWorker(), noop)
  }

  check()
  queryClient.getQueryCache().subscribe((event) => {
    if (event.query.queryHash === hash) check()
  })
}
