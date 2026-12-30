import { ORPCError } from '@orpc/client'
import { useQueryClient } from '@tanstack/react-query'
import { type PreparePaystackOutput, SECRET_KEY_MESSAGE, secretKeyInput } from '@vento/shared'
import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { meQuery } from '@/features/account/api'
import { refreshRecords } from '@/features/approvals/use-decide'
import { client, orpc } from '@/lib/orpc'
import { INTEGRATIONS_COPY } from './integrations-words'
import { invalidatePaystack } from './paystack-queries'

/** The refusals that belong under *Secret key* (plan §7 "Errors sit under the field"). */
const KEY_REASONS = new Set(['key_format', 'key_rejected', 'key_in_use', 'live_keys_off'])

export type ConnectProblems = {
  key?: string
  settlement?: string
  /** Paystack didn't answer: beside **Try again**. */
  unavailable?: boolean
}

const unavailable = (error: unknown) =>
  errorReason(error) === 'provider_unavailable' ||
  (error instanceof ORPCError && error.code === 'SERVICE_UNAVAILABLE')

/**
 * Connect Paystack's two calls (plan §2 rules 3 and 5): **Test connection** sends the key once;
 * when it works the key is dropped from memory at once (the server holds it, sealed, on a pending
 * row) and only its last 4 come back. **Send for approval** sends the tested connection's id.
 * The key goes straight to the client, never through a mutation, so no cache ever keeps it.
 */
export function useConnect(entityId: string, onDone: () => void) {
  const queryClient = useQueryClient()
  const [result, setResult] = useState<PreparePaystackOutput | null>(null)
  const [problems, setProblems] = useState<ConnectProblems>({})
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState<'test' | 'send' | null>(null)
  // State lags a fast second tap or Enter; the ref doesn't.
  const busy = useRef(false)
  const begin = (kind: 'test' | 'send') => {
    busy.current = true
    setPending(kind)
  }
  const end = () => {
    busy.current = false
    setPending(null)
  }

  /** True once it works; otherwise the field to focus, if the problem is one field's. */
  async function test(
    key: string,
    settlementAccountId: string,
  ): Promise<true | 'key' | 'settlement' | null> {
    if (busy.current) return null
    const parsed = secretKeyInput.safeParse(key)
    const next: ConnectProblems = {
      key: parsed.success ? undefined : SECRET_KEY_MESSAGE,
      settlement: settlementAccountId ? undefined : 'Choose where Paystack pays out',
    }
    setProblems(next)
    setError(null)
    if (!parsed.success) return 'key'
    if (next.settlement) return 'settlement'
    if (!connection.isOnline()) {
      setError(new Error(OFFLINE_SAVE_ERROR))
      return null
    }
    begin('test')
    try {
      const out = await client.paystack.prepare({
        entityId,
        secretKey: parsed.data,
        settlementAccountId,
      })
      setResult(out)
      return true
    } catch (caught) {
      const reason = errorReason(caught)
      if (reason && KEY_REASONS.has(reason)) {
        setProblems({ key: apiErrorMessage(caught) })
        return 'key'
      }
      if (reason === 'account_unavailable') {
        setProblems({ settlement: apiErrorMessage(caught) })
        invalidatePaystack(queryClient)
        return 'settlement'
      }
      if (unavailable(caught)) setProblems({ unavailable: true })
      else setError(caught)
      return null
    } finally {
      end()
    }
  }

  async function send(extra: { reason?: string; processorNoticeConfirmed?: true }) {
    if (busy.current || !result) return false
    if (!connection.isOnline()) {
      setError(new Error(OFFLINE_SAVE_ERROR))
      return false
    }
    setError(null)
    setProblems({})
    begin('send')
    try {
      const out = await client.paystack.request({ pendingId: result.pendingId, ...extra })
      if (out.status === 'connected') {
        toast.success(out.notice)
        // Connected at once, as an approval would: the gateway on Bank accounts, its ledger
        // account, the checklist and the cards.
        refreshRecords(queryClient, 'finance.paystack.connect')
      } else toast.success(INTEGRATIONS_COPY.sent)
      void queryClient.invalidateQueries({ queryKey: orpc.approvals.key() })
      void queryClient.invalidateQueries({ queryKey: meQuery().queryKey })
      invalidatePaystack(queryClient, { poll: true })
      setResult(null)
      onDone()
      return true
    } catch (caught) {
      if (unavailable(caught)) setProblems({ unavailable: true })
      else setError(caught)
      invalidatePaystack(queryClient)
      return false
    } finally {
      end()
    }
  }

  /** Closing with a tested connection unsent (or trying another key): its key is wiped now. */
  function discard() {
    if (!result) return
    void client.paystack.discard({ pendingId: result.pendingId }).catch(() => {})
    setResult(null)
  }

  return {
    result,
    problems,
    error,
    pending,
    test,
    send,
    discard,
    /** **Use a different key**: the tested row is wiped, back to the field. */
    again: () => {
      discard()
      setError(null)
    },
    setProblem: (field: 'key' | 'settlement', message: string | undefined) =>
      setProblems((prev) => ({ ...prev, [field]: message })),
  }
}
