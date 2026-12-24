import type { QueryClient } from '@tanstack/react-query'
import type { BoqItemRow } from '@vento/shared'
import { errorReason, OFFLINE_SAVE_ERROR, toastApiError } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { invalidateCosts } from './costs-queries'

/*
 * Remove an item, with Undo (design-system: undo over confirm). Undo adds the item back from what
 * the server returned (PR 1 review): if its material was archived meanwhile, or its area went,
 * the item comes back without that link and the toast says so, rather than failing.
 * Undo is a new add, not a reversal: the item gets a new id, goes to the end of its phase, no
 * longer counts as part of an import (Undo import won't remove it), and Activity shows it removed
 * then added.
 */

const UNDO_MS = 8000

type Removed = NonNullable<Awaited<ReturnType<typeof client.projects.boq.removeItem>>['removed']>

/**
 * Adds the removed item back. A material archived meanwhile (`material_archived`) or an area
 * removed meanwhile (`area_archived`) is dropped and tried again; anything else is the error.
 * Returns what was dropped. At most three calls (both dropped).
 */
export async function readd(removed: Removed): Promise<string[]> {
  const input = { ...removed }
  const dropped: string[] = []
  for (;;) {
    try {
      await client.projects.boq.addItem(input)
      return dropped
    } catch (error) {
      const reason = errorReason(error)
      if (reason === 'material_archived' && input.materialId) {
        input.materialId = null
        dropped.push('material')
      } else if (reason === 'area_archived' && input.areaId) {
        input.areaId = null
        dropped.push('area')
      } else {
        throw error
      }
    }
  }
}

/** "Item restored", or what it came back without: "Item restored without Cement 42.5R: it's archived." */
export function restoredText(item: BoqItemRow, dropped: readonly string[]): string {
  const material = dropped.includes('material') && item.material
  const area = dropped.includes('area') && item.area
  if (material && area) return `Item restored without ${item.material?.name} or ${item.area?.name}.`
  if (material) return `Item restored without ${item.material?.name}: it's archived.`
  if (area) return `Item restored without ${item.area?.name}: that area was removed.`
  return 'Item restored'
}

export async function restore(
  queryClient: QueryClient,
  projectId: string,
  item: BoqItemRow,
  removed: Removed,
) {
  if (!connection.isOnline()) {
    toast.error(OFFLINE_SAVE_ERROR)
    return
  }
  try {
    const dropped = await readd(removed)
    toast.success(restoredText(item, dropped))
  } catch (error) {
    toastApiError(error)
  } finally {
    invalidateCosts(queryClient, projectId)
  }
}

type RemoveOutput = Awaited<ReturnType<typeof client.projects.boq.removeItem>>

/**
 * After **Remove item**: "Item removed · Undo", or, when the removal waits for approval
 * (decision 0038), the engine's "Sent to Olumide Bankole for approval": nothing went yet, so
 * there's nothing to undo.
 */
export function afterRemove(
  queryClient: QueryClient,
  projectId: string,
  item: BoqItemRow,
  { removed, waiting }: RemoveOutput,
): void {
  invalidateCosts(queryClient, projectId)
  if (!removed) {
    toast.success(waiting?.notice ?? 'Sent for approval')
    return
  }
  toast.success('Item removed', {
    duration: UNDO_MS,
    action: { label: 'Undo', onClick: () => void restore(queryClient, projectId, item, removed) },
  })
}
