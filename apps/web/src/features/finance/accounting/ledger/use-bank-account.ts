import type { UseQueryResult } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import type { LedgerAccountOption } from './ledger-accounts'
import type { useLedgerAddress } from './use-ledger-address'

/**
 * `?bank=` from Bank accounts' View ledger: swapped for that bank account's own ledger account.
 * The accounts may have been read before the bank account was added (cached), so they're read
 * once more before giving up; then the address drops `bank` and the page says why.
 */
export function useBankAccount(
  bank: string | undefined,
  accounts: UseQueryResult<LedgerAccountOption[]>,
  address: ReturnType<typeof useLedgerAddress>,
) {
  const retried = useRef<string>(undefined)
  const [missing, setMissing] = useState<string>()
  const { data: list, isFetching, refetch } = accounts
  useEffect(() => {
    if (!bank || !list || isFetching) return
    const found = list.find((a) => a.bankAccount?.id === bank)
    if (!found && retried.current !== bank) {
      retried.current = bank
      void refetch()
      return
    }
    setMissing(found ? undefined : bank)
    address.correct({ bank: undefined, account: found?.id, page: undefined })
  }, [bank, list, isFetching, refetch, address])
  return {
    /** Still looking: the picker isn't focused, as the account is about to be filled in. */
    finding: bank !== undefined,
    /** The bank account had no ledger account here: the picker says so. */
    missing: missing !== undefined && !bank,
  }
}
