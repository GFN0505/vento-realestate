import { ORPCError } from '@orpc/client'
import { useQueryClient } from '@tanstack/react-query'
import type { RemitStart } from '@vento/shared'
import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { readJson, writeJson } from '@vento/ui/lib/storage'
import { useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import {
  fieldOfReason,
  parseRemit,
  type RemitProblems,
  type RemitValues,
  START_CHANGED,
} from './remit-values'
import { invalidateTaxes } from './taxes-queries'
import { TAXES_COPY } from './taxes-words'
import { emailCreditNotesNow } from './use-credit-notes'

/** This device's last account WHT was remitted from (ids only; never sent). */
const ACCOUNTS_KEY = 'vento:finance:wht-remit-accounts'
const isIds = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === 'string')

/** The only account, or the one this device remitted from last; with two or more and none, none. */
export function startAccount(start: RemitStart): string {
  if (start.accounts.length === 1) return start.accounts[0]?.id ?? ''
  const ids = readJson(ACCOUNTS_KEY, isIds) ?? []
  return ids.find((id) => start.accounts.some((a) => a.id === id)) ?? ''
}

const remember = (id: string) => {
  const ids = readJson(ACCOUNTS_KEY, isIds) ?? []
  writeJson(ACCOUNTS_KEY, [id, ...ids.filter((x) => x !== id)].slice(0, 10))
}

/** An input check with no reason ("Input validation failed") is never shown as is. */
const NOT_RECORDED = new ORPCError('BAD_REQUEST', { message: TAXES_COPY.notRecorded })
const unexplained = (e: unknown) =>
  e instanceof ORPCError && e.code === 'BAD_REQUEST' && errorReason(e) === null

/**
 * Recording a remittance, once per sheet: the `requestKey` is made when the sheet opens, so a
 * double tap or a retry after a dropped connection records it once (rule 9). Money waits for the
 * server. A refusal keeps everything typed; `stale`, `nothing_to_remit` and a reversal waiting
 * read the sheet's figure again, so the next try sends what it now shows.
 */
export function useRemit(start: RemitStart, refresh: () => void, onDone: () => void) {
  const queryClient = useQueryClient()
  const [requestKey] = useState(() => crypto.randomUUID())
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)

  /** The field problems to show, or null when it went (or the footer says why it didn't). */
  async function remit(values: RemitValues): Promise<RemitProblems | null> {
    if (pending) return null
    const parsed = parseRemit(start, values, requestKey)
    if (!parsed.ok) return parsed.problems
    if (!connection.isOnline()) {
      setError(new Error(OFFLINE_SAVE_ERROR))
      return null
    }
    setError(null)
    setPending(true)
    try {
      const out = await client.finance.taxes.remit(parsed.input)
      remember(values.collectionAccountId)
      // Not awaited: the sheet closes on the answer; Taxes, the overview, Home and bills catch up.
      invalidateTaxes(queryClient, true)
      // "December WHT to the NRS recorded · ₦892,000.00 · 2 credit notes ready".
      toast.success(out.notice, {
        action:
          out.creditNotes > 0
            ? {
                label: TAXES_COPY.email,
                onClick: () => emailCreditNotesNow(queryClient, out.remittanceId),
              }
            : undefined,
      })
      onDone()
    } catch (caught) {
      const reason = errorReason(caught)
      if (reason && START_CHANGED.has(reason)) refresh()
      const field = fieldOfReason(reason)
      if (field) return { [field]: apiErrorMessage(caught) }
      setError(unexplained(caught) ? NOT_RECORDED : caught)
    } finally {
      setPending(false)
    }
    return null
  }

  return { pending, error, remit, stale: errorReason(error) === 'stale' }
}
