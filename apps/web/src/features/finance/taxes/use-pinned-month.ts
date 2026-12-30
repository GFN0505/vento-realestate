import { useQueryClient } from '@tanstack/react-query'
import type { TaxesMonth } from '@vento/shared'
import { useEffect } from 'react'
import { taxesMonthQuery } from './taxes-queries'
import { useTaxesAddress } from './use-taxes-address'

/**
 * Taxes opens on the earliest month with WHT left when the address names none. Once that answer
 * is in, the month goes into the address (replaced, so Back isn't a step): recording its last
 * remittance then reads the same month again, not the next one with WHT left, and the sheets and
 * focus stay on it. The answer seeds the pinned month's cache, so there is no second read.
 */
export function usePinnedMonth(
  entity: string | undefined,
  month: string | undefined,
  settled: TaxesMonth | undefined,
) {
  const queryClient = useQueryClient()
  const address = useTaxesAddress()
  const opened = settled?.month
  useEffect(() => {
    if (month || !settled || !opened) return
    queryClient.setQueryData(taxesMonthQuery({ entity, month: opened }).queryKey, settled)
    address.pinMonth(opened)
  }, [month, opened, settled, entity, queryClient, address])
}
