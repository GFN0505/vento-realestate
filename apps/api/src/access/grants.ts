import { and, asc, eq, inArray } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { entities, projects } from '@/db/schema'
import { conflict, forbidden, notFound } from '@/lib/errors'
import { projectScope } from '@/modules/projects/project-access'
import type { ServiceContext } from './context'

const ENTITY_UNAVAILABLE = 'One of the companies you chose is no longer available. Choose again.'
const projectArchived = (name: string) => `${name} is archived. Choose another project.`
const PROJECT_LIMIT =
  'You can only give access to the projects you can see. Choose them instead of companies.'

type GrantCtx = Pick<ServiceContext, 'organizationId' | 'member'>

/**
 * Entities a granter may put in a limit (member update or invitation). They must be this
 * organization's and active, and a granter limited to some entities can only grant within them:
 * they can't give "all entities", and an entity outside their limit is not found, as everywhere.
 * A granter limited to projects can give neither (decision 0030): companies would be wider than
 * their own access. An archived entity of this organization is `entity_unavailable`.
 */
export async function assertGrantableEntities(
  tx: DbOrTx,
  ctx: GrantCtx,
  entityIds: string[] | null,
) {
  if (ctx.member.projectIds !== null) throw forbidden('project_limit', PROJECT_LIMIT)
  const granterLimit = ctx.member.entityIds
  if (granterLimit !== null) {
    if (entityIds === null) {
      throw forbidden(
        'entity_limit',
        'You can only give access to the companies you can see. Choose them instead of all companies.',
      )
    }
    if (entityIds.some((id) => !granterLimit.includes(id))) throw notFound()
  }
  if (!entityIds) return []
  const unique = [...new Set(entityIds)]
  const rows = await tx
    .select({ id: entities.id, name: entities.name, status: entities.status })
    .from(entities)
    .where(and(eq(entities.organizationId, ctx.organizationId), inArray(entities.id, unique)))
  if (rows.length !== unique.length) throw notFound()
  if (rows.some((r) => r.status !== 'active')) {
    throw conflict('entity_unavailable', ENTITY_UNAVAILABLE)
  }
  return rows.map(({ id, name }) => ({ id, name }))
}

/**
 * Projects a granter may put in a limit, by name. Loaded through the granter's own projectScope,
 * so a project outside their access (or another organization's) is NOT_FOUND, as is any project
 * when Projects isn't available. A newly added archived one is `project_unavailable`, named (the
 * granter can see it); one the member already `held` stays, archived or not, so editing the rest
 * of a limit never drops it. Locked FOR SHARE: an archive running alongside waits for this write,
 * or commits first and is seen here.
 */
export async function assertGrantableProjects(
  tx: DbOrTx,
  ctx: GrantCtx & Pick<ServiceContext, 'features'>,
  projectIds: readonly string[],
  held: readonly string[] = [],
) {
  if (!ctx.features.has('projects')) throw notFound()
  const unique = [...new Set(projectIds)]
  const rows = await tx
    .select({ id: projects.id, name: projects.name, archivedAt: projects.archivedAt })
    .from(projects)
    .where(and(projectScope(ctx), inArray(projects.id, unique)))
    .orderBy(asc(projects.name), asc(projects.id))
    .for('share', { of: projects })
  if (rows.length !== unique.length) throw notFound()
  const archived = rows.find((r) => r.archivedAt !== null && !held.includes(r.id))
  if (archived) throw conflict('project_unavailable', projectArchived(archived.name))
  return rows.map(({ id, name }) => ({ id, name }))
}

/**
 * A service input whose project limit may be left out by internal callers (seed, fixtures,
 * tests written before project limits): missing means not limited to projects.
 */
export type ProjectsOptional<T extends { projectIds: string[] | null }> = Omit<T, 'projectIds'> & {
  projectIds?: string[] | null
}

export type GrantedAccess = {
  entities: { id: string; name: string }[]
  projects: { id: string; name: string }[]
}

/**
 * One kind of access at a time (plan question 9): projects when `projectIds` is set, else
 * companies (or all). zod refuses both; this is the server's own check.
 */
export async function assertGrantableAccess(
  tx: DbOrTx,
  ctx: GrantCtx & Pick<ServiceContext, 'features'>,
  access: { entityIds: string[] | null; projectIds?: string[] | null },
  /** The projects the member already has (a member update); none for an invitation. */
  held: readonly string[] = [],
): Promise<GrantedAccess> {
  const projectIds = access.projectIds ?? null
  if (projectIds !== null) {
    if (access.entityIds !== null) throw forbidden('project_limit', PROJECT_LIMIT)
    return { entities: [], projects: await assertGrantableProjects(tx, ctx, projectIds, held) }
  }
  return { entities: await assertGrantableEntities(tx, ctx, access.entityIds), projects: [] }
}
