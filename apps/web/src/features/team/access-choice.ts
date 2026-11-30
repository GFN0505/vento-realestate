import type { EntityAccess } from '@vento/shared'

/*
 * Access is one kind at a time (decision 0030): all companies, some companies or some projects.
 * These turn what's on screen into what the API takes, so no change can widen access by
 * accident.
 */

export type AccessMode = 'all' | 'some' | 'projects'

/** The Access field's value: the chosen kind, with the companies and projects ticked for each. */
export type AccessValue = {
  mode: AccessMode
  ids: readonly string[]
  projectIds: readonly string[]
}

/**
 * What `members.updateAccess` and `invitations.create` take. `projectIds` omitted keeps a
 * member's project limit as it is (a role change or Undo never widens access).
 */
export type AccessPayload = { entityIds: string[] | null; projectIds?: string[] | null }

/** A kind someone chose on screen: null for a kind they turned away from. */
export function chosenAccess(value: AccessValue): AccessPayload {
  if (value.mode === 'projects') return { entityIds: null, projectIds: [...value.projectIds] }
  return { entityIds: value.mode === 'all' ? null : [...value.ids], projectIds: null }
}

/**
 * The row's access as it stands, for a change that leaves access alone (a role from the row
 * menu, Undo, Make owner). A project limit is kept by leaving `projectIds` out.
 */
export function currentAccess(row: { access: EntityAccess }): AccessPayload {
  const { access } = row
  if (access.kind === 'some') return { entityIds: access.entities.map((e) => e.id) }
  return { entityIds: null }
}

/** The form's starting value for a row. */
export function accessValueOf(access: EntityAccess): AccessValue {
  if (access.kind === 'projects') {
    return { mode: 'projects', ids: [], projectIds: access.projects.map((p) => p.id) }
  }
  if (access.kind === 'some') {
    return { mode: 'some', ids: access.entities.map((e) => e.id), projectIds: [] }
  }
  return { mode: 'all', ids: [], projectIds: [] }
}

/** For an invitation, where nothing is kept: omitted means not limited to projects. */
export function invitationAccess(access: EntityAccess): AccessPayload {
  if (access.kind === 'projects') {
    return { entityIds: null, projectIds: access.projects.map((p) => p.id) }
  }
  return currentAccess({ access })
}
