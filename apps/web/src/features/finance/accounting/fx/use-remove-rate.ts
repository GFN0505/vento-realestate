import { useQueryClient } from '@tanstack/react-query'
import type { FxRateRow } from '@vento/shared'
import { apiErrorMessage, OFFLINE_SAVE_ERROR, toastApiError } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { focusRate, MENU_ATTR } from './fx-focus'
import { refreshFx } from './fx-queries'
import { rateName, removedNotice } from './fx-words'

/**
 * **Remove** an unused rate at once, with Undo (undo over confirm: adding it back is one call).
 * A rate someone used meanwhile is refused with **Withdraw** in the toast. Focus moves to the
 * next row's ⋯ when the removed row leaves.
 */
export function useRemoveRate(
  onWithdraw: (r: FxRateRow) => void,
  /** Accounting create: Undo adds the rate back, so without it there's no Undo. */
  canUndo = true,
) {
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const refresh = () => refreshFx(queryClient)
  const mark = (id: string, on: boolean) =>
    setBusy((prev) => {
      const next = new Set(prev)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })

  const undo = (r: FxRateRow) =>
    void client.accounting.fx.rates
      .add({
        currency: r.currency,
        date: r.date,
        rate: r.rate,
        source: r.source,
        ...(r.note && { note: r.note }),
        confirmJump: true,
      })
      .then(async (added) => {
        await refresh()
        toast.success(`${rateName(r)} added back`)
        // A mocked or empty answer still says it was added; focus only follows a real row.
        if (added) focusRate(added.id)
      })
      .catch(toastApiError)

  async function remove(r: FxRateRow, trigger: HTMLElement | null) {
    if (busy.has(r.id)) return
    if (!connection.isOnline()) return void toast.error(OFFLINE_SAVE_ERROR)
    const all = () => [...document.querySelectorAll<HTMLElement>(`[${MENU_ATTR}]`)]
    const at = trigger ? all().indexOf(trigger) : -1
    mark(r.id, true)
    try {
      await client.accounting.fx.rates.remove({ id: r.id, version: r.version })
      await refresh()
      toast.success(
        removedNotice(r),
        canUndo ? { action: { label: 'Undo', onClick: () => undo(r) } } : undefined,
      )
    } catch (error) {
      void refresh()
      if (errorReason(error) === 'rate_used') {
        toast.error(apiErrorMessage(error), {
          action: { label: 'Withdraw', onClick: () => onWithdraw(r) },
        })
      } else toastApiError(error)
    } finally {
      mark(r.id, false)
    }
    // The row has gone: the next row's ⋯ takes focus instead of the page.
    requestAnimationFrame(() => {
      if (!trigger || trigger.isConnected || at < 0) return
      const active = document.activeElement
      if (active && active !== document.body) return
      const left = all()
      left[Math.min(at, left.length - 1)]?.focus()
    })
  }

  return { busy, remove }
}
