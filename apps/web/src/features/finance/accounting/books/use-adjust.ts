import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { OFFLINE_SAVE_ERROR, toastApiError } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { openingsQuery } from './books-queries'

/**
 * **Adjust opening balances** (plan Q2, 0068): opens round 2+ (or the one already open) and goes
 * to it. Refused once a month is locked, in the server's words.
 */
export function useAdjust(entityId: string) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [pending, setPending] = useState(false)
  async function adjust() {
    if (pending) return
    if (!connection.isOnline()) return void toast.error(OFFLINE_SAVE_ERROR)
    setPending(true)
    try {
      const round = await client.accounting.openings.adjust({ entityId })
      queryClient.setQueryData(openingsQuery(entityId).queryKey, round)
      await navigate({ to: '/finance/accounting/books/opening', search: { entity: entityId } })
    } catch (error) {
      toastApiError(error)
    } finally {
      setPending(false)
    }
  }
  return { adjust, pending }
}
