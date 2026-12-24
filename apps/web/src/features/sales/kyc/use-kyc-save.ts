import { ORPCError } from '@orpc/client'
import { useQueryClient } from '@tanstack/react-query'
import type { KycDetail, SaveKycInput } from '@vento/shared'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { useState } from 'react'
import { toast } from 'sonner'
import { kycQuery } from '@/features/contacts/contacts-queries'
import { invalidateBuyers } from '@/features/sales/buyers/buyers-queries'
import { client } from '@/lib/orpc'
import type { KycField, KycProblems } from './kyc-values'
import { savedToast } from './kyc-words'

/** Refusals that belong beside a field, in the server's words (which never echo a number). */
const FIELD_REASONS: Record<string, KycField> = {
  id_number_taken: 'idNumber',
  id_number_invalid: 'idNumber',
  id_number_needed: 'idNumber',
  file_unavailable: 'idScan',
  shared_fields_locked: 'address',
}

/** `id_number_taken`: the buyer whose KYC holds the number, when the viewer may open them. */
export function takenBy(error: unknown): { id: string; name: string } | null {
  if (!(error instanceof ORPCError)) return null
  const contact = (error.data as { contact?: { id?: unknown; name?: unknown } } | undefined)
    ?.contact
  return typeof contact?.id === 'string' && typeof contact.name === 'string'
    ? { id: contact.id, name: contact.name }
    : null
}

type Options = {
  show: (problems: KycProblems, taken?: { id: string; name: string } | null) => void
  saved: () => void
  onClose: () => void
}

/**
 * Save KYC, called directly (not through a mutation, whose cache would keep the input): the ID
 * number exists only in this call's arguments (decision 0041). Input stays on any failure.
 */
export function useKycSave({ show, saved, onClose }: Options) {
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [stale, setStale] = useState(false)

  async function save(input: SaveKycInput): Promise<KycDetail | null> {
    setError(null)
    if (!connection.isOnline()) {
      setError(new Error(OFFLINE_SAVE_ERROR))
      return null
    }
    setPending(true)
    try {
      const result = await client.sales.kyc.save(input)
      queryClient.setQueryData(kycQuery(result.contactId).queryKey, result)
      invalidateBuyers(queryClient)
      saved()
      onClose()
      toast.success(savedToast(result))
      return result
    } catch (caught) {
      const reason = errorReason(caught) ?? ''
      const field = FIELD_REASONS[reason]
      if (field && caught instanceof Error) {
        const message =
          reason === 'id_number_taken'
            ? caught.message.replace(/\s*Open [^.]+\.$/, '')
            : caught.message
        show({ [field]: message }, reason === 'id_number_taken' ? takenBy(caught) : null)
      } else {
        setStale(reason === 'stale')
        setError(caught)
      }
      return null
    } finally {
      setPending(false)
    }
  }

  return { pending, error, stale, setStale, setError, save }
}
