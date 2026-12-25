import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import type { OpeningLineInput, OpeningRound, TrialBalanceRow } from '@vento/shared'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { client, orpc } from '@/lib/orpc'
import { openingsQuery } from '../books-queries'

/** Refusals that mean the round moved on: read it again so the page shows what's true now. */
const MOVED_ON = new Set(['stale', 'opening_sent', 'opening_posted', 'not_started', 'books_locked'])

/** Every write answers with the round as it now is (or refuses, changing nothing). */
function refreshOn(queryClient: QueryClient, entityId: string, error: unknown): never {
  if (MOVED_ON.has(errorReason(error) ?? '')) {
    void queryClient.invalidateQueries({ queryKey: openingsQuery(entityId).queryKey })
  }
  throw error
}

function online() {
  if (!connection.isOnline()) throw new Error(OFFLINE_SAVE_ERROR)
}

/**
 * Opening balances' writes (plan §4), each at the version the page shows. The answer replaces the
 * cached round; a refusal leaves what was typed where it was and says why.
 */
export function useOpeningActions(entityId: string) {
  const queryClient = useQueryClient()
  const key = openingsQuery(entityId).queryKey
  const version = () => {
    const r = queryClient.getQueryData<OpeningRound>(key)
    if (!r) throw new Error('The opening balances are still loading. Try again in a moment.')
    return r.version
  }
  const keep = (round: OpeningRound) => {
    queryClient.setQueryData(key, round)
    return round
  }
  const run = async <T>(job: () => Promise<T>): Promise<T> => {
    online()
    try {
      return await job()
    } catch (error) {
      return refreshOn(queryClient, entityId, error)
    }
  }

  return {
    setLine: (line: OpeningLineInput) =>
      run(async () =>
        keep(await client.accounting.openings.setLine({ entityId, version: version(), line })),
      ),
    removeLine: (lineId: string) =>
      run(async () =>
        keep(await client.accounting.openings.removeLine({ entityId, version: version(), lineId })),
      ),
    balance: () =>
      run(async () =>
        keep(await client.accounting.openings.balanceWithEquity({ entityId, version: version() })),
      ),
    /** `check`: read and checked as an import, nothing saved (the confirm comes after). */
    importLines: (rows: TrialBalanceRow[], options: { check?: boolean } = {}) =>
      run(async () => {
        const out = await client.accounting.openings.importLines({
          entityId,
          version: version(),
          rows,
          ...(options.check && { check: true }),
        })
        if (out.ok && !options.check) keep(out.round)
        return out
      }),
    send: (note: string | undefined) =>
      run(async () => {
        const out = await client.accounting.openings.send({ entityId, version: version(), note })
        keep(out.round)
        // The books' state and cards, the setup checklist's Start your books row, the inbox and
        // the top bar's count all moved.
        for (const queryKey of [
          orpc.accounting.key(),
          orpc.checklist.key(),
          orpc.approvals.key(),
        ]) {
          void queryClient.invalidateQueries({ queryKey })
        }
        return out
      }),
  }
}

export type OpeningActions = ReturnType<typeof useOpeningActions>
