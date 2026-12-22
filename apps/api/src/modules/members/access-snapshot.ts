import { z } from 'zod'
import type { LimitDetails } from '@/access/effective-limits'

// A member's access rows when a role change was asked for. A make-owner request can wait days;
// a payload that keeps the project limit (projectIds omitted) or names all companies means
// "as they are now", so if someone changes the access meanwhile, applying it could widen it.
// The request records the rows and goes stale when they differ.

export const accessSnapshot = z.object({
  kind: z.enum(['all', 'entities', 'projects']),
  entityIds: z.array(z.uuid()),
  projectIds: z.array(z.uuid()),
})

export type AccessSnapshot = z.output<typeof accessSnapshot>

/** The limit rows themselves (not the effective companies), sorted. */
export function snapshotOf(limits: Pick<LimitDetails, 'entities' | 'projects'>): AccessSnapshot {
  const entityIds = limits.entities.map((e) => e.id).sort()
  const projectIds = limits.projects.map((p) => p.id).sort()
  const kind = projectIds.length ? 'projects' : entityIds.length ? 'entities' : 'all'
  return { kind, entityIds, projectIds }
}

const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, i) => id === b[i])

/**
 * The member's access is still what the request saw. A request saved before access was recorded
 * predates project limits: its target had none then, so any project row now is a change.
 */
export function accessUnchanged(
  recorded: AccessSnapshot | undefined,
  now: Pick<LimitDetails, 'entities' | 'projects'>,
): boolean {
  const current = snapshotOf(now)
  if (!recorded) return current.kind !== 'projects'
  return (
    recorded.kind === current.kind &&
    sameIds(recorded.entityIds, current.entityIds) &&
    sameIds(recorded.projectIds, current.projectIds)
  )
}
