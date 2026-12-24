import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import type { SetReleasedOutput } from '@vento/shared'
import { OFFLINE_SAVE_ERROR, toastApiErrorAt } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { SALES_TOAST } from '../sales-toast'
import { invalidateSales } from './units-queries'

const UNDO_MS = 8_000

type Unit = { id: string; number: string }

/** "A-14 released for sale", "12 units held back". */
export function releasedToast(changed: readonly Unit[], released: boolean): string {
  const what = released ? 'released for sale' : 'held back'
  const [only] = changed
  return changed.length === 1 && only ? `${only.number} ${what}` : `${changed.length} units ${what}`
}

/** The refusals, one sentence each: "A-14 has a sale. Only available units can be held back." */
export const refusedText = (out: SetReleasedOutput) => out.refused.map((r) => r.reason).join(' ')

async function setReleased(
  queryClient: QueryClient,
  units: readonly Unit[],
  released: boolean,
  undoable: boolean,
): Promise<SetReleasedOutput | null> {
  if (!connection.isOnline()) {
    toast.error(OFFLINE_SAVE_ERROR, SALES_TOAST)
    return null
  }
  try {
    const out = await client.sales.units.setReleased({ ids: units.map((u) => u.id), released })
    invalidateSales(queryClient)
    const changed = units.filter((u) => out.changed.includes(u.id))
    if (changed.length > 0) {
      toast.success(releasedToast(changed, released), {
        ...SALES_TOAST,
        description: out.refused.length > 0 ? refusedText(out) : undefined,
        ...(undoable && {
          duration: UNDO_MS,
          action: {
            label: 'Undo',
            onClick: () => void setReleased(queryClient, changed, !released, false),
          },
        }),
      })
    } else if (out.refused.length > 0) {
      toast.error(refusedText(out), SALES_TOAST)
    } else {
      toast(released ? 'Already released for sale' : 'Already held back', SALES_TOAST)
    }
    return out
  } catch (error) {
    toastApiErrorAt(error, SALES_TOAST)
    return null
  }
}

/**
 * **Release for sale** / **Hold back** for one unit or a selection: reversible, so it runs at once
 * with Undo (the inverse call); refusals ("A-14 has a sale…") are listed in the toast.
 */
export function useRelease() {
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  return {
    pending,
    run: async (units: readonly Unit[], released: boolean) => {
      setPending(true)
      try {
        return await setReleased(queryClient, units, released, true)
      } finally {
        setPending(false)
      }
    },
  }
}
