import { ORPCError } from '@orpc/client'
import type { QueryClient } from '@tanstack/react-query'
import { notFound } from '@tanstack/react-router'
import type { DiarySetup, Me } from '@vento/shared'
import { connection } from '@vento/ui/lib/connection'
import { isNetworkFailure } from '@vento/ui/lib/error-data'
import { meQuery } from '@/features/account/api'
import { client } from '@/lib/orpc'
import type { Owner } from '../outbox/types'
import { cachedSetup, forgetSetups, saveSetup } from './setup-cache'

// The site forms' loaders: the setup from the server, kept on the phone each time; with no
// signal (or a link too weak to answer in 8 s), the copy kept on the phone (decision 0031).
// The diary's entry form and, since slice 4, the receive form share it.

export type EntrySetup = { setup: DiarySetup; owner: Owner; fromPhone: boolean }

const SETUP_TIMEOUT_MS = 8000

const unreachable = (error: unknown) =>
  isNetworkFailure(error) ||
  (error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError'))

/** The signed-in member as an outbox owner, with `me` (the shell's, or the offline snapshot). */
export function ownerFrom(queryClient: QueryClient): { me: Me; owner: Owner } {
  const me = queryClient.getQueryData<Me>(meQuery().queryKey)
  if (!me?.organization) throw notFound()
  return { me, owner: { userId: me.user.id, organizationId: me.organization.id } }
}

type Source<T> = {
  fetch: (signal: AbortSignal) => Promise<T>
  cached: (owner: Owner) => Promise<T | null>
  save: (owner: Owner, setup: T) => Promise<void>
  /** Signed out, refused or gone (401, 403, 404): what the phone kept for this person goes. */
  forget: (owner: Owner) => Promise<void>
}

const refusesSetup = (error: unknown) =>
  error instanceof ORPCError && [401, 403, 404].includes(error.status)

/** The server's setup, else (offline, or too slow) the phone's copy; neither: the offline page. */
export async function setupFromServerOrPhone<T>(
  owner: Owner,
  source: Source<T>,
): Promise<{ setup: T; fromPhone: boolean }> {
  if (!connection.isOnline()) {
    const kept = await source.cached(owner).catch(() => null)
    if (kept) return { setup: kept, fromPhone: true }
  }
  try {
    const setup = await source.fetch(AbortSignal.timeout(SETUP_TIMEOUT_MS))
    void source.save(owner, setup).catch(() => {})
    return { setup, fromPhone: false }
  } catch (error) {
    if (refusesSetup(error)) await source.forget(owner).catch(() => {})
    if (!unreachable(error)) throw error
    const kept = await source.cached(owner).catch(() => null)
    // A network failure: the shell's offline page, never a server error.
    if (!kept) throw isNetworkFailure(error) ? error : new TypeError('Setup timed out')
    return { setup: kept, fromPhone: true }
  }
}

export async function loadEntrySetup(queryClient: QueryClient): Promise<EntrySetup> {
  const { owner } = ownerFrom(queryClient)
  const loaded = await setupFromServerOrPhone(owner, {
    fetch: (signal) => client.projects.diary.setup({}, { signal }),
    cached: cachedSetup,
    save: saveSetup,
    forget: forgetSetups,
  })
  return { ...loaded, owner }
}
