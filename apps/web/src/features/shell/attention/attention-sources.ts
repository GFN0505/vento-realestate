import type { LandBlocker, ProjectQueueItem } from '@vento/shared'
import { projectQueueRow, type QueueLink } from '@/features/projects/home/projects-home-words'
import type { HomeQueueItem } from '@/features/shell/home-queue'
import { blockerRows } from './executive-land-words'

/*
 * *Needs attention* for owners and admins (plan §7): Land & title's blocked parcels and
 * Projects' milestones over 7 days late, merged into one queue by date, then impact. With a
 * project chosen, Land's parcel-wide blockers give way to that project's own blocked parcels
 * (from `projects.home`), so the queue follows the project filter without Land knowing it.
 */

export type AttentionRow = HomeQueueItem & { link: QueueLink }

type Sources = {
  /** null: Land & title isn't shown (unavailable or no view). */
  land: readonly LandBlocker[] | null
  /** null: Projects isn't shown. */
  projects: readonly ProjectQueueItem[] | null
  projectChosen: boolean
  canViewLand: boolean
  today: string
}

const IMPACT = { rose: 0, amber: 1, slate: 2 } as const

export function attentionRows({
  land,
  projects,
  projectChosen,
  canViewLand,
  today,
}: Sources): AttentionRow[] {
  const fromLand = projectChosen
    ? []
    : blockerRows(land ?? [], today).map((row, i) => ({
        ...row,
        link: { kind: 'parcel' as const, parcelId: row.parcelId },
        sortOn: land?.[i]?.since ?? null,
      }))
  const fromProjects = (projects ?? []).map((item) => projectQueueRow(item, today, canViewLand))
  return [...fromLand, ...fromProjects]
    .map((row, order) => ({ row, order }))
    .sort((a, b) => {
      const x = a.row.sortOn ?? '9999'
      const y = b.row.sortOn ?? '9999'
      if (x !== y) return x < y ? -1 : 1
      const impact = IMPACT[a.row.due.tone] - IMPACT[b.row.due.tone]
      return impact || a.order - b.order
    })
    .map(({ row: { sortOn: _, ...row } }) => row)
}
