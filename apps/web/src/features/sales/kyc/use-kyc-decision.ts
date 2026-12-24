import { useQueryClient } from '@tanstack/react-query'
import type { KycDetail } from '@vento/shared'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { useState } from 'react'
import { toast } from 'sonner'
import { kycQuery } from '@/features/contacts/contacts-queries'
import { invalidateBuyers } from '@/features/sales/buyers/buyers-queries'
import { client } from '@/lib/orpc'
import { decidedToast } from './kyc-words'

/**
 * Verify KYC and Flag (plan §2): sent against the version the card shows, so a save someone made
 * meanwhile is never decided unseen. The server's refusal is kept for the dialog to show in place
 * ("You entered these details, so someone else verifies them."); a stale one also reloads the card.
 */
export function useKycDecision(name: string, kyc: KycDetail, onDone: () => void) {
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function decide(outcome: 'verified' | 'flagged', note: string) {
    setError(null)
    if (!connection.isOnline()) return setError(OFFLINE_SAVE_ERROR)
    setPending(true)
    const input = { contactId: kyc.contactId, expectedVersion: kyc.version }
    try {
      const saved =
        outcome === 'verified'
          ? await client.sales.kyc.verify({ ...input, note })
          : await client.sales.kyc.flag({ ...input, note })
      queryClient.setQueryData(kycQuery(kyc.contactId).queryKey, saved)
      invalidateBuyers(queryClient)
      toast.success(decidedToast(name, outcome))
      onDone()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "That didn't go through. Try again.")
      if (errorReason(caught) === 'stale') {
        void queryClient.invalidateQueries({ queryKey: kycQuery(kyc.contactId).queryKey })
      }
    } finally {
      setPending(false)
    }
  }

  return { pending, error, decide, clearError: () => setError(null) }
}
