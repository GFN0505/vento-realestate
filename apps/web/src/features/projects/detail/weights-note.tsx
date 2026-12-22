import type { ProjectDetail } from '@vento/shared'
import { unweightedNote } from '../costs/costs-words'

/**
 * Under the Gantt, once the BoQ weights progress (decision 0034): which phases have no BoQ
 * items and so count for nothing ("Handover has no BoQ items, so it doesn't count towards
 * progress."). Nothing before there's a BoQ, or when every phase has items.
 */
export function WeightsNote({ project }: { project: ProjectDetail }) {
  const costs = project.costs
  const note = costs?.weightedBy === 'budget' ? unweightedNote(costs.unweightedPhases) : null
  if (!note) return null
  return <p className="-mt-2 text-sm text-muted-foreground">{note}</p>
}
