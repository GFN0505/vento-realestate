import type { BoqPendingChange } from '@vento/shared'

/*
 * Where each waiting BoQ change shows on this page of the BoQ (decision 0038): an edit or removal
 * on its item's row; anything else (an add, a change to an item on another page) in its phase's
 * strip; an import, its Undo, or a phase not on this page in the strip above the table. Nothing
 * waiting is ever left out.
 */

export type PendingGroups = {
  /** Edits and removals of items on this page, by item. */
  byItem: ReadonlyMap<string, BoqPendingChange>
  /** The rest, under phases this page shows. */
  byPhase: ReadonlyMap<string, readonly BoqPendingChange[]>
  /** Imports, Undos, and phases not on this page. */
  loose: readonly BoqPendingChange[]
}

export const NO_PENDING: PendingGroups = { byItem: new Map(), byPhase: new Map(), loose: [] }

export function groupPending(
  pending: readonly BoqPendingChange[],
  items: readonly { id: string; phaseId: string }[],
  /** The phase chip that's on: changes in other phases don't show under it. */
  phaseFilter: string | undefined,
): PendingGroups {
  const shown = phaseFilter ? pending.filter((p) => p.phaseId === phaseFilter) : pending
  const onPage = new Set(items.map((i) => i.id))
  const phases = new Set(items.map((i) => i.phaseId))
  const byItem = new Map<string, BoqPendingChange>()
  const byPhase = new Map<string, BoqPendingChange[]>()
  const loose: BoqPendingChange[] = []
  for (const change of shown) {
    if (change.itemId && onPage.has(change.itemId)) byItem.set(change.itemId, change)
    else if (change.phaseId && phases.has(change.phaseId)) {
      byPhase.set(change.phaseId, [...(byPhase.get(change.phaseId) ?? []), change])
    } else loose.push(change)
  }
  return { byItem, byPhase, loose }
}
