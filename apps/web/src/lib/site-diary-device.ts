import { ORPCError } from '@orpc/client'
import type { Me } from '@vento/shared'
import { isNetworkFailure } from '@vento/ui/lib/error-data'
import { readItem, writeItem } from '@vento/ui/lib/storage'
import { can } from '@/lib/permissions'

// The site's phone parts on this device (decision 0031): who they are for (the diary, and since
// slice 4 receiving goods), and the addresses that open with no signal. Tiny on purpose: the app
// guard, the top bar and the app's start read it on Home's first load; everything it gates loads
// lazily.

/** The addresses that open with no signal: the diary form and the receive form. */
const OFFLINE_START_PATHS = ['/diary/new', '/goods/new']

/**
 * With no signal at start, only the site forms open, as the last person signed in on this
 * phone. Never after a 401 or any answer from the server: only a request that didn't get out.
 */
export function startsOffline(error: unknown, pathname: string): boolean {
  return isNetworkFailure(error) && OFFLINE_START_PATHS.includes(pathname.replace(/\/$/, ''))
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

// Who last queued something in the outbox on this device. The runner and chip keep running for
// them even after their access changes, so what waits is refused with a reason and stays visible
// and removable rather than going silent (plan §6). Cleared once their outbox is empty.
const QUEUED_KEY = 'vento-site:queued'
export const queuedUser = (): string | null => readItem(QUEUED_KEY)
export const markQueued = (userId: string | null) => writeItem(QUEUED_KEY, userId)

/** The organization has the site diary and the member can see Projects: the outbox runs. */
export function usesSiteDiary(me: Me | undefined): boolean {
  if (!me?.member || !me.organization) return false
  return (
    me.features.some((f) => f.key === 'projects.site_diary') &&
    can(me.member.permissions, 'projects', 'view')
  )
}

/** …and can add entries. */
export function addsDiaryEntries(me: Me | undefined): boolean {
  return usesSiteDiary(me) && can(me?.member?.permissions ?? null, 'projects', 'create')
}

/** The organization has purchasing and the member can receive goods (slice 4). */
export function receivesGoods(me: Me | undefined): boolean {
  if (!me?.member || !me.organization) return false
  return (
    me.features.some((f) => f.key === 'projects.procurement') &&
    can(me.member.permissions, 'projects', 'create')
  )
}

/**
 * The outbox runs, and its chip shows: the diary's members, those who receive goods, and anyone
 * with something still queued on this device (it must be refused visibly, never go silent).
 */
export const usesOutbox = (me: Me | undefined) =>
  usesSiteDiary(me) ||
  receivesGoods(me) ||
  (me?.organization != null && me.user.id === queuedUser())

/** The service worker and the offline start are set up: for whoever saves on site. */
export const savesOnSite = (me: Me | undefined) => addsDiaryEntries(me) || receivesGoods(me)
