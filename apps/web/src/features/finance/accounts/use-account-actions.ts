import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import { type CollectionAccountRow, collectionAccountLabel } from '@vento/shared'
import { OFFLINE_SAVE_ERROR, toastApiError } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { accountsKey } from './accounts-queries'

const UNDO_MS = 8_000

type Account = Pick<
  CollectionAccountRow,
  'id' | 'kind' | 'bankName' | 'accountName' | 'accountNumber' | 'entityName'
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

async function restore(queryClient: QueryClient, a: Account) {
  await guarded(async () => {
    await client.finance.collectionAccounts.restore({ id: a.id })
    await refresh(queryClient)
    toast.success(`${accountLabel(a)} restored`)
  })
}

/**
 * The ⋯ actions on a bank account. Archive is reversible, so it runs at once with Undo (undo
 * over confirm); accounts are never deleted (receipts name them).
 */
export function useAccountActions() {
  const queryClient = useQueryClient()
  return {
    archive: (a: Account) =>
      guarded(async () => {
        await client.finance.collectionAccounts.archive({ id: a.id })
        await refresh(queryClient)
        toast.success(`${accountLabel(a)} archived`, {
          duration: UNDO_MS,
          action: { label: 'Undo', onClick: () => void restore(queryClient, a) },
        })
      }),
    restore: (a: Account) => restore(queryClient, a),
  }
}

export type AccountActions = ReturnType<typeof useAccountActions>
