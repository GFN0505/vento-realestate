import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import {
  type CollectionAccountRow,
  type CollectionAccountSaved,
  collectionAccountLabel,
} from '@vento/shared'
import { OFFLINE_SAVE_ERROR, toastApiError } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { accountsKey } from './accounts-queries'

const UNDO_MS = 8_000

type Account = Pick<
  CollectionAccountRow,
  | 'id'
  | 'kind'
  | 'bankName'
  | 'accountName'
  | 'accountNumber'
  | 'entityName'
  | 'currency'
  | 'showOnLetters'
>

/** "Wema Bank ··6789", or a gateway's own name ("Paystack · Victoria Gardens Dev. Ltd"). */
export const accountLabel = (
  a: Pick<Account, 'kind' | 'bankName' | 'accountName' | 'accountNumber'>,
) => collectionAccountLabel(a)

const refresh = (queryClient: QueryClient) =>
  queryClient.invalidateQueries({ queryKey: accountsKey() })

async function guarded(job: () => Promise<void>): Promise<boolean> {
  if (!connection.isOnline()) {
    toast.error(OFFLINE_SAVE_ERROR)
    return false
  }
  try {
    await job()
    return true
  } catch (error) {
    toastApiError(error)
    return false
  }
}

/** "Wema Bank ··6789 restored", or where its showing went for approval (B7). */
export function restoredToast(a: Account, saved: CollectionAccountSaved): string {
  if (!saved.notice) return `${accountLabel(a)} restored`
  const sent = saved.notice.charAt(0).toLowerCase() + saved.notice.slice(1)
  return `${accountLabel(a)} restored · ${sent}`
}

/** Restoring an account that was shown on letters, waiting for its Why? (B7, answer 3). */
export type RestoreAsk = {
  account: Account
  pending: boolean
  error: unknown
  reason: string
}

/**
 * The ⋯ actions on a bank account. Archive is reversible, so it runs at once with Undo (undo
 * over confirm); accounts are never deleted (receipts name them). Restoring (or Undo on) an
 * account that was shown on letters asks the Owner (B7, coordinator answer 3): the server answers
 * `reason_required`, and `ask` holds the account until **Why?** is sent. The only owner restores
 * at once.
 */
export function useAccountActions() {
  const queryClient = useQueryClient()
  const [ask, setAsk] = useState<RestoreAsk | null>(null)

  async function restore(a: Account, reason?: string) {
    if (!connection.isOnline()) {
      toast.error(OFFLINE_SAVE_ERROR)
      return
    }
    if (reason !== undefined) setAsk((s) => s && { ...s, pending: true, error: null })
    try {
      const saved = await client.finance.collectionAccounts.restore({
        id: a.id,
        ...(reason !== undefined && { reason }),
      })
      setAsk(null)
      await refresh(queryClient)
      toast.success(restoredToast(a, saved))
    } catch (error) {
      if (reason === undefined && errorReason(error) === 'reason_required') {
        setAsk({ account: a, pending: false, error: null, reason: '' })
        return
      }
      if (reason !== undefined) {
        setAsk((s) => s && { ...s, pending: false, error })
        return
      }
      toastApiError(error)
    }
  }

  return {
    archive: (a: Account) =>
      guarded(async () => {
        await client.finance.collectionAccounts.archive({ id: a.id })
        await refresh(queryClient)
        toast.success(`${accountLabel(a)} archived`, {
          duration: UNDO_MS,
          action: { label: 'Undo', onClick: () => void restore(a) },
        })
      }),
    restore: (a: Account) => restore(a),
    /** The restore waiting for Why?, and what to do with it (the page renders the sheet). */
    ask,
    sendAsk: (reason: string) => {
      if (ask) void restore(ask.account, reason)
    },
    keepReason: (reason: string) => setAsk((s) => s && { ...s, reason }),
    closeAsk: () => setAsk((s) => (s?.pending ? s : null)),
  }
}

export type AccountActions = ReturnType<typeof useAccountActions>
