import { ORPCError } from '@orpc/client'
import { useQueryClient } from '@tanstack/react-query'
import type { BillPayStart } from '@vento/shared'
import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { rememberAccount } from '../record/account-memory'
import { billQuery, invalidateBills } from './bills-queries'
import {
  BILL_CHANGED_REASONS,
  fieldOfReason,
  type PayProblems,
  type PayValues,
  parsePay,
} from './pay-values'
import { PAY_COPY } from './pay-words'
import { payStartQuery } from './use-pay-preview'

/**
 * A refusal with no reason is the input check ("Input validation failed"): never shown as is. The
 * sheet's own checks catch what a person can fix, so this is ours; closing reads the bill afresh.
 */
const NOT_RECORDED = new ORPCError('BAD_REQUEST', { message: PAY_COPY.notRecorded })
const unexplained = (e: unknown) =>
  e instanceof ORPCError && e.code === 'BAD_REQUEST' && errorReason(e) === null

/** This device's last account paid from, apart from Record receipt's. */
export const PAY_ACCOUNTS_KEY = 'vento:finance:bill-pay-accounts'

/**
 * Recording a payment, once per sheet: the `requestKey` is made when the sheet opens, so a
 * double tap or a retry after a dropped connection records the payment once (rule 11). Money
 * waits for the server: nothing changes on screen until it answers. A refusal keeps everything
 * typed; `stale` reads the bill and the sheet's figures again.
 */
export function usePayBill(start: BillPayStart, onDone: () => void) {
  const queryClient = useQueryClient()
  const [requestKey] = useState(() => crypto.randomUUID())
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: billQuery(start.billId).queryKey })
    void queryClient.invalidateQueries({ queryKey: payStartQuery(start.billId).queryKey })
  }

  /** The field problems to show, or null when it went (or the footer says why it didn't). */
  async function pay(values: PayValues): Promise<PayProblems | null> {
    if (pending) return null
    const parsed = parsePay(start, values, requestKey)
    if (!parsed.ok) return parsed.problems
    if (!connection.isOnline()) {
      setError(new Error(OFFLINE_SAVE_ERROR))
      return null
    }
    setError(null)
    setPending(true)
    try {
      const out = await client.finance.bills.pay(parsed.input)
      rememberAccount(values.collectionAccountId, PAY_ACCOUNTS_KEY)
      queryClient.setQueryData(billQuery(out.bill.id).queryKey, out.bill)
      // Not awaited: the sheet closes on the answer; Bills, You owe, Spent and Home catch up.
      invalidateBills(queryClient)
      // The server's words, so a repeated request reads the same: "BILL-0001 paid · ₦392,000.00 WHT
      // kept back for the NRS, due 21 Jan 2027" (the due date with Taxes, Finance slice 10).
      toast.success(out.notice)
      onDone()
    } catch (caught) {
      const reason = errorReason(caught)
      if (reason && BILL_CHANGED_REASONS.has(reason)) refresh()
      const field = fieldOfReason(reason)
      if (field) return { [field]: apiErrorMessage(caught) }
      setError(unexplained(caught) ? NOT_RECORDED : caught)
    } finally {
      setPending(false)
    }
    return null
  }

  return { pending, error, pay, stale: errorReason(error) === 'stale', refresh }
}
