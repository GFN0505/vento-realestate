import type { BoqImportJob } from '@vento/shared'
import type { StatusTone } from '@vento/ui/components/status-badge'
import { formatDate } from '@vento/ui/lib/format'
import { formatDateTimeYear } from '@vento/ui/lib/format-more'
import { naira } from '../money-words'
import { IMPORT_COPY, itemsText } from './import-words'

/** A history row's chip. A rejected import reads as that outcome, in rose. */
export function historyStatus(job: BoqImportJob): { tone: StatusTone; label: string } {
  if (job.status === 'imported') return { tone: 'emerald', label: 'Imported' }
  if (job.status === 'undone') {
    // Short, so it sits under the name on a phone; who undid it is in the line below.
    return { tone: 'slate', label: `Undone${job.undoneAt ? ` ${formatDate(job.undoneAt)}` : ''}` }
  }
  if (job.status === 'staged' && job.lastRequest?.status === 'rejected') {
    return { tone: 'rose', label: 'Rejected' }
  }
  // Not sent yet: a draft to continue or cancel, apart from one waiting for approval.
  if (job.status === 'staged') return { tone: 'slate', label: IMPORT_COPY.notFinishedChip }
  if (job.status === 'waiting') return { tone: 'amber', label: 'Waiting for approval' }
  return { tone: 'slate', label: 'Cancelled' }
}

/**
 * "Kunle Ojo · 2 Dec 2026, 04:26 · 3 items · ₦10,900,000". An import sent for approval (or sent
 * and rejected, expired or cancelled) has no items on the BoQ: what its request asks to add.
 */
export function historyMeta(job: BoqImportJob): string {
  const asked = job.requestedItems !== null
  const items = asked
    ? itemsText(job.requestedItems ?? 0)
    : job.status === 'imported' && itemsText(job.itemCount)
  const total = asked ? job.requestedTotal : job.total
  return [
    job.undoneBy && `Undone by ${job.undoneBy.name}`,
    job.importedBy?.name ?? job.createdBy.name,
    formatDateTimeYear(job.importedAt ?? job.createdAt),
    items,
    total && naira(total),
  ]
    .filter(Boolean)
    .join(' · ')
}
