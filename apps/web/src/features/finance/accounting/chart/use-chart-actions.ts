import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import type { AccountRow, ChartList } from '@vento/shared'
import { OFFLINE_SAVE_ERROR, toastApiError } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { chartKey } from './chart-queries'
import { toastArchived, toastRestored, toastSwitched } from './chart-words'

export const UNDO_MS = 8_000

type Company = { id: string; name: string }

const refresh = (queryClient: QueryClient) =>
  queryClient.invalidateQueries({ queryKey: chartKey() })

/** Patches the row in every cached page that shows it, each from its own copy. */
function patchRow(queryClient: QueryClient, id: string, patch: (row: AccountRow) => AccountRow) {
  queryClient.setQueriesData<ChartList>({ queryKey: chartKey() }, (list) =>
    list?.items ? { ...list, items: list.items.map((r) => (r.id === id ? patch(r) : r)) } : list,
  )
}

/** The row's `off` with one company switched: each cached page keeps its own view of the rest. */
function switched(off: readonly string[], company: string, on: boolean): string[] {
  const rest = off.filter((id) => id !== company)
  return on ? rest : [...rest, company]
}

export async function guarded(job: () => Promise<void>): Promise<boolean> {
  if (!connection.isOnline()) {
    toast.error(OFFLINE_SAVE_ERROR)
    return false
  }
  try {
    await job()
    return true
  } catch (error) {
    toastApiError(error)
    return false
  }
}

/**
 * The ⋯ actions on an account (plan §7). All reversible, so they run at once with Undo (undo over
 * confirm). Switching is a safe toggle, so the row changes before the server answers and goes back
 * if it refuses; archive and restore wait for the server, the row dimmed meanwhile.
 */
export function useChartActions() {
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  // Said to screen readers with the toast: where its Undo is (Sonner's region, Alt+T).
  const [said, setSaid] = useState('')
  const hold = async (id: string, job: () => Promise<void>) => {
    setBusy((s) => new Set(s).add(id))
    try {
      return await guarded(job)
    } finally {
      setBusy((s) => {
        const next = new Set(s)
        next.delete(id)
        return next
      })
    }
  }
  const done = (message: string, undo: (() => void) | false) => {
    toast.success(message, {
      duration: UNDO_MS,
      ...(undo && { action: { label: 'Undo', onClick: undo } }),
    })
    setSaid(undo ? `${message}. ${UNDO_SAID}` : message)
  }

  async function archive(a: AccountRow, undo = true): Promise<boolean> {
    return hold(a.id, async () => {
      const saved = await client.accounting.chart.archive({ id: a.id, version: a.version })
      await refresh(queryClient)
      done(toastArchived(saved), undo && (() => void restore(saved, false)))
    })
  }

  async function restore(a: AccountRow, undo = true): Promise<boolean> {
    return hold(a.id, async () => {
      const saved = await client.accounting.chart.restore({ id: a.id, version: a.version })
      await refresh(queryClient)
      done(toastRestored(saved), undo && (() => void archive(saved, false)))
    })
  }

  async function switchFor(a: AccountRow, company: Company, on: boolean, undo = true) {
    // A read landing now would overwrite the guess with the old state.
    await queryClient.cancelQueries({ queryKey: chartKey() })
    patchRow(queryClient, a.id, (r) => ({ ...r, off: switched(r.off, company.id, on) }))
    const ok = await guarded(async () => {
      const saved = await client.accounting.chart.switch({ id: a.id, entityId: company.id, on })
      // The rest of the row from the server; `off` stays each page's own (it may be narrowed).
      patchRow(queryClient, a.id, (r) => ({ ...saved, off: r.off }))
      done(
        toastSwitched(saved, on, company.name),
        undo && (() => void switchFor(saved, company, !on, false)),
      )
    })
    if (!ok) patchRow(queryClient, a.id, (r) => ({ ...r, off: switched(r.off, company.id, !on) }))
    // Settles every page either way (a refusal may mean the row changed under us).
    void refresh(queryClient)
    return ok
  }

  return { archive, restore, switchFor, busy, said, announce: setSaid }
}

/** After a toast with Undo, for screen readers. */
export const UNDO_SAID = 'Undo is in the notifications: press Alt+T.'

export type ChartActions = ReturnType<typeof useChartActions>
