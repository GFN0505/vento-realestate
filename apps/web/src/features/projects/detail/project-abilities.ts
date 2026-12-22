import type { NextStatus, ProjectDetail, ProjectStatus } from '@vento/shared'

/** What the viewer can do on this project: nothing that writes while it's read-only. */
export function projectAbilities(p: ProjectDetail) {
  const writable = p.readOnly === null
  return {
    edit: writable && p.can.edit,
    progress: writable && p.can.edit && p.phases.length > 0,
    linkParcels: writable && p.can.linkParcels && p.parcels !== null,
    changeStatus: writable && p.can.changeStatus,
    archive: writable && p.can.delete,
    restore: p.readOnly === 'archived' && p.can.delete,
  }
}

export type ProjectAbilities = ReturnType<typeof projectAbilities>

/** The status move that is the project's next step, by where it stands. */
const NEXT_STEP: Partial<Record<ProjectStatus, ProjectStatus>> = {
  planning: 'approved',
  approved: 'in_construction',
}

export type PrimaryAction = { kind: 'status'; next: NextStatus } | { kind: 'progress' } | null

/**
 * The header's one primary action follows the status: planning → **Mark approved**, approved →
 * **Start construction**, then **Update progress**. The move leaves the ⋯ menu while it's here.
 */
export function primaryAction(p: ProjectDetail, abilities: ProjectAbilities): PrimaryAction {
  const step = NEXT_STEP[p.status]
  if (step) {
    const next = p.nextStatuses.find((s) => s.status === step)
    return next && abilities.changeStatus ? { kind: 'status', next } : null
  }
  return abilities.progress ? { kind: 'progress' } : null
}
