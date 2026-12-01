import { ORPCError } from '@orpc/client'
import type { Me } from '@vento/shared'
import { isNetworkFailure } from '@/lib/error-data'
import { can } from '@/lib/permissions'
import { readItem, writeItem } from '@/lib/storage'

// The site diary on this device (decision 0031): who its phone parts are for, and the one
// address that opens with no signal. Tiny on purpose: the app guard, the top bar and the app's
// start read it on Home's first load; everything it gates loads lazily.

/** The one address that opens with no signal. */
export const OFFLINE_START_PATH = '/diary/new'

/**
 * With no signal at start, only the diary form opens, as the last person signed in on this
 * phone. Never after a 401 or any answer from the server: only a request that didn't get out.
 */
export function startsOffline(error: unknown, pathname: string): boolean {
  return isNetworkFailure(error) && pathname.replace(/\/$/, '') === OFFLINE_START_PATH
}

/**
 * The offline start refused because the last sign-in on this phone has ended (or was never
 * recorded). A TypeError, so the shell shows its offline page, with words to sign in.
 */
export class OfflineSignInNeeded extends TypeError {
  constructor() {
    super('The last sign-in on this phone has ended')
    this.name = 'OfflineSignInNeeded'
  }
}

// Whose offline start (snapshot and setup) this phone holds. A second key beside the snapshot
// in IndexedDB: the offline start needs both to agree, and a fresh `me` for anyone else, or a
// 401 or 403, clears what's kept without loading the diary for people who don't use it.
const DEVICE_USER_KEY = 'vento-site:user'

/** A 401 or 403 from `me`: the session is gone or refused, so the offline start goes too. */
export function endsSession(error: unknown): boolean {
  return error instanceof ORPCError && (error.status === 401 || error.status === 403)
}

export const deviceUser = (): string | null => readItem(DEVICE_USER_KEY)
export const markDeviceUser = (userId: string | null) => writeItem(DEVICE_USER_KEY, userId)

/** The organization has the site diary and the member can see Projects: the outbox runs. */
export function usesSiteDiary(me: Me | undefined): boolean {
  if (!me?.member || !me.organization) return false
  return (
    me.features.some((f) => f.key === 'projects.site_diary') &&
    can(me.member.permissions, 'projects', 'view')
  )
}

/** …and can add entries: the service worker and the offline start are set up for them. */
export function addsDiaryEntries(me: Me | undefined): boolean {
  return usesSiteDiary(me) && can(me?.member?.permissions ?? null, 'projects', 'create')
}
