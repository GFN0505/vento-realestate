import { useQueryClient } from '@tanstack/react-query'
import type { Bill, BillInput, UpdateBillInput } from '@vento/shared'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import type { SaveIntent } from './bill-footer'
import { billQuery, invalidateBills } from './bills-queries'

export type BillBase = Pick<Bill, 'id' | 'version'>
export type BillSaveInput = { create: BillInput } | { update: UpdateBillInput }

/**
 * Saves the draft (create or update). **Send for approval** then goes to the bill, where the shared
 * sheet opens on the saved draft (`onStored` hands it over). Nothing is queued offline: money waits for a
 * connection, and what was typed stays. Once `create` has answered, the form updates that bill,
 * so a retried send after a failure can never record a second one.
 */
export function useBillSave(
  initialBase: BillBase | null,
  onStored: (bill: Bill, intent: SaveIntent) => void,
) {
  const queryClient = useQueryClient()
  const [base, setBase] = useState<BillBase | null>(initialBase)
  const [pending, setPending] = useState<SaveIntent | null>(null)
  const [error, setError] = useState<unknown>(null)

  async function save(intent: SaveIntent, build: (base: BillBase | null) => BillSaveInput | null) {
    const input = build(base)
    if (!input) return
    setError(null)
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setPending(intent)
    try {
      const bill =
        'create' in input
          ? await client.finance.bills.create(input.create)
          : await client.finance.bills.update(input.update)
      queryClient.setQueryData(billQuery(bill.id).queryKey, bill)
      invalidateBills(queryClient)
      setBase({ id: bill.id, version: bill.version })
      if (intent === 'draft') toast.success(`${bill.number} saved as a draft`)
      onStored(bill, intent)
    } catch (caught) {
      setError(caught)
    } finally {
      setPending(null)
    }
  }

  return {
    base,
    pending,
    error,
    clearError: () => setError(null),
    save: (intent: SaveIntent, build: Parameters<typeof save>[1]) => void save(intent, build),
  }
}
