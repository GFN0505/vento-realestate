import type { QueryClient } from '@tanstack/react-query'
import { notFound } from '@tanstack/react-router'
import type { DiarySetup, Me } from '@vento/shared'
import { meQuery } from '@/features/account/api'
import { connection } from '@/lib/connection'
import { isNetworkFailure } from '@/lib/error-data'
import { client } from '@/lib/orpc'
import type { Owner } from '../outbox/types'
import { cachedSetup, saveSetup } from './setup-cache'

// The entry form's loader: the setup from the server, kept on the phone each time; with no
// signal (or a link too weak to answer in 8 s), the copy kept on the phone (decision 0031).

export type EntrySetup = { setup: DiarySetup; owner: Owner; fromPhone: boolean }

const SETUP_TIMEOUT_MS = 8000

const unreachable = (error: unknown) =>
  isNetworkFailure(error) ||
  (error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError'))

export async function loadEntrySetup(queryClient: QueryClient): Promise<EntrySetup> {
  const me = queryClient.getQueryData<Me>(meQuery().queryKey)
  if (!me?.organization) throw notFound()
  const owner = { userId: me.user.id, organizationId: me.organization.id }
  if (!connection.isOnline()) {
    const kept = await cachedSetup(owner).catch(() => null)
    if (kept) return { setup: kept, owner, fromPhone: true }
  }
  try {
    const setup = await client.projects.diary.setup(
      {},
      { signal: AbortSignal.timeout(SETUP_TIMEOUT_MS) },
    )
    void saveSetup(owner, setup).catch(() => {})
    return { setup, owner, fromPhone: false }
  } catch (error) {
    if (!unreachable(error)) throw error
    const kept = await cachedSetup(owner).catch(() => null)
    // A network failure: the shell's offline page, never a server error.
    if (!kept) throw isNetworkFailure(error) ? error : new TypeError('Setup timed out')
    return { setup: kept, owner, fromPhone: true }
  }
}
