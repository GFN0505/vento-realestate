import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type FxRateRow, withdrawFxRateInput } from '@vento/shared'
import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason, isNotFound } from '@vento/ui/lib/error-data'
import { useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { focusRate } from './fx-focus'
import { refreshFx } from './fx-queries'
import { FX_COPY, nowText, withdrawnNotice } from './fx-words'

/** Why a withdrawal didn't go through. */
export type WithdrawRefusal =
  /** Nobody used it: **Correct it** instead. */
  | { kind: 'not_used'; message: string }
  /** Someone changed it; `now` once their version is in, and Withdraw may be pressed again. */
  | { kind: 'stale'; message: string; now?: string }
  | { kind: 'settled'; message: string }
  | { kind: 'error'; message: string }

const SETTLED = new Set(['rate_withdrawn', 'all_entities_required', 'access_changed'])

/**
 * **Withdraw rate**: kept, struck through, never offered again. The toast offers **Add the right
 * rate** for the same currency, day and source.
 */
export function useWithdrawRate(
  row: FxRateRow,
  on: { onDone: () => void; onAddRight: () => void },
) {
  const queryClient = useQueryClient()
  const [reasonError, setReasonError] = useState<string | null>(null)
  const [refusal, setRefusal] = useState<WithdrawRefusal | null>(null)
  const refresh = () => refreshFx(queryClient)
  const save = useMutation({
    mutationFn: (input: { id: string; version: number; reason: string }) => {
      if (!connection.isOnline()) return Promise.reject(new Error(OFFLINE_SAVE_ERROR))
      return client.accounting.fx.rates.withdraw(input)
    },
    onSuccess: () => {
      // Once the list has it again: its ⋯ when withdrawn rates show, else Add rate.
      void refresh().then(() => focusRate(row.id))
      toast.success(withdrawnNotice(row), {
        action: { label: 'Add the right rate', onClick: on.onAddRight },
      })
      on.onDone()
    },
    onError: (error) => {
      const reason = errorReason(error)
      const message = apiErrorMessage(error)
      void refresh()
      if (isNotFound(error))
        return setRefusal({ kind: 'settled', message: FX_COPY.removedMeanwhile })
      if (reason === 'rate_not_used') return setRefusal({ kind: 'not_used', message })
      if (reason === 'stale') return setRefusal({ kind: 'stale', message })
      setRefusal({ kind: reason && SETTLED.has(reason) ? 'settled' : 'error', message })
    },
  })

  function submit(reason: string): boolean {
    if (save.isPending) return true
    const parsed = withdrawFxRateInput.safeParse({ id: row.id, version: row.version, reason })
    if (!parsed.success) {
      const issue = parsed.error.issues.find((i) => i.path[0] === 'reason')
      setReasonError(reason.trim() ? (issue?.message ?? null) : 'Say why the rate is withdrawn')
      return false
    }
    setReasonError(null)
    save.mutate(parsed.data)
    return true
  }

  return {
    reasonError,
    refusal,
    pending: save.isPending,
    submit,
    clearReasonError: () => setReasonError(null),
    clearRefusal: () => setRefusal(null),
    /** The other person's version has come in. */
    sawFresh: (live: FxRateRow) =>
      refusal?.kind === 'stale' && setRefusal({ ...refusal, now: nowText(live) }),
  }
}
