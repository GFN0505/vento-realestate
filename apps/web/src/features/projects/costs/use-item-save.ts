import { useQueryClient } from '@tanstack/react-query'
import { errorReason, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { useState } from 'react'
import { gateFor, RUN } from './boq-gate'
import { boqRefusal } from './boq-refusal'
import type { ChangeSummary } from './budget-change-words'
import { invalidateCosts } from './costs-queries'
import type { ItemGate } from './item-gates'

/** Check the latest found the item gone. */
export const ITEM_GONE = 'This item was removed from the BoQ a moment ago.'

/** *Send for approval* is open: what it says, and the send that adds the approver's Why?. */
export type Asking = {
  summary: ChangeSummary
  chain: string | null
  blocked: string | null
  send: (reason: string) => void
}

/**
 * One save from the item sheet. Input stays on any refusal. When someone saved first (`stale`,
 * naming who), **Check the latest** reads the item again and hands it to the form, which keeps
 * what this person changed on top.
 *
 * A change that moves money on a project whose original budget is kept (decision 0038) asks
 * `approvals.preview` first: when a rule applies, *Send for approval* opens instead and the same
 * call goes again with **Why?**. If the server asks for a reason the preview didn't (the budget
 * was kept a moment ago), the sheet opens then.
 *
 * A change found waiting on the item (`waiting_for_approval`) refreshes the BoQ, so the sheet
 * shows who it waits on (and **Cancel request** to its maker); the per-minute limit says how long.
 */
export function useItemSave(projectId: string) {
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [stale, setStale] = useState(false)
  const [refreshed, setRefreshed] = useState(false)
  const [asking, setAsking] = useState<Asking | null>(null)
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<unknown>(null)

  function refused(caught: unknown) {
    setError(boqRefusal(caught, 'item'))
    setStale(errorReason(caught) === 'stale')
    if (errorReason(caught) === 'waiting_for_approval') invalidateCosts(queryClient, projectId)
  }

  function ask<T>(
    gate: ItemGate,
    found: { chain: string | null; blocked: string | null },
    call: (reason?: string) => Promise<T>,
    onSaved: (value: T) => void,
  ) {
    setSendError(null)
    setAsking({
      summary: gate.summary,
      ...found,
      send: async (reason) => {
        setSendError(null)
        if (!connection.isOnline()) return setSendError(new Error(OFFLINE_SAVE_ERROR))
        setSending(true)
        try {
          const value = await call(reason)
          setAsking(null)
          setStale(false)
          onSaved(value)
        } catch (caught) {
          // Someone saved first: back on the form, with Check the latest.
          if (errorReason(caught) === 'stale') {
            setAsking(null)
            refused(caught)
          } else setSendError(boqRefusal(caught, 'item'))
        } finally {
          setSending(false)
        }
      },
    })
  }

  async function run<T>(
    call: (reason?: string) => Promise<T>,
    onSaved: (value: T) => void,
    gate: ItemGate | null = null,
  ) {
    setError(null)
    setRefreshed(false)
    if (!connection.isOnline()) {
      setError(new Error(OFFLINE_SAVE_ERROR))
      return
    }
    setPending(true)
    try {
      const found = gate?.preview ? await gateFor(queryClient, gate.subject, gate.amount) : RUN
      if (gate && found.ask) return ask(gate, found, call, onSaved)
      const value = await call()
      setStale(false)
      onSaved(value)
    } catch (caught) {
      if (gate && errorReason(caught) === 'reason_required') {
        ask(gate, { chain: null, blocked: null }, call, onSaved)
      } else refused(caught)
    } finally {
      setPending(false)
    }
  }

  async function checkLatest(read: () => Promise<boolean>) {
    setChecking(true)
    try {
      const found = await read()
      setStale(false)
      setError(found ? null : ITEM_GONE)
      setRefreshed(found)
    } catch (caught) {
      setError(caught)
    } finally {
      setChecking(false)
    }
  }

  return {
    pending,
    checking,
    error,
    stale,
    refreshed,
    run,
    checkLatest,
    asking,
    sending,
    sendError,
    closeAsking: () => setAsking(null),
    /** The refusal was dealt with elsewhere (its request cancelled from the sheet). */
    dismiss: () => setError(null),
  }
}

export type ItemSave = ReturnType<typeof useItemSave>
