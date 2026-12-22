import type { managerOptionsInput } from '@vento/shared'
import { and, asc, eq, ilike, type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { coversEntitySql, coversProjectSql, projectIdsSql } from '@/access/effective-limits'
import { entityScope } from '@/access/entity-scope'
import type { DbOrTx } from '@/db/client'
import { qualified } from '@/db/qualified'
import { runQueries } from '@/db/run-queries'
import { entities, members, roles, users } from '@/db/schema'
import { badRequest, notFound } from '@/lib/errors'
import { likePattern } from '@/lib/like'
import { pageOffset, toPage } from '@/lib/paginate'
import { loadProject } from './project-access'

// Who may manage a project (plan §5): an active member whose role can edit Projects, whose
// effective companies include the project's and, when limited to projects, who has this one
// (decision 0030). A new project (`projectId` null) is outside every project limit.

/** Members who may manage a project under `entityId` (correlated on `members`). */
function canManage(entityId: string, projectId: string | null): SQL {
  const id = qualified(members.id)
  return sql`${qualified(members.status)} = 'active'
    and exists (select 1 from role_permissions rp
      where rp.role_id = ${qualified(members.roleId)} and rp.module = 'projects'
        and rp.action = 'edit')
    and ${coversEntitySql(id, entityId)}
    and ${projectId === null ? sql`${projectIdsSql(id)} is null` : coversProjectSql(id, projectId)}`
}

/** BAD_REQUEST `manager_unavailable` unless this member may manage this project of `entity`. */
export async function assertManager(
  db: DbOrTx,
  organizationId: string,
  memberId: string,
  entity: { id: string; name: string },
  projectId: string | null,
): Promise<void> {
  if (!(await mayManage(db, organizationId, memberId, entity.id, projectId))) {
    throw badRequest(
      'manager_unavailable',
      `Choose someone who can edit projects in ${entity.name}.`,
    )
  }
}

export async function mayManage(
  db: DbOrTx,
  organizationId: string,
  memberId: string,
  entityId: string,
  projectId: string | null,
): Promise<boolean> {
  const [row] = await db
    .select({ id: members.id })
    .from(members)
    .where(
      and(
        eq(members.organizationId, organizationId),
        eq(members.id, memberId),
        canManage(entityId, projectId),
      ),
    )
  return Boolean(row)
}

/** Project manager choices for a company in the viewer's scope (else NOT_FOUND), by name. */
export async function managerOptions(
  ctx: ServiceContext,
  input: z.output<typeof managerOptionsInput>,
) {
  const [entity] = await ctx.db
    .select({ id: entities.id })
    .from(entities)
    .where(
      and(
        eq(entities.organizationId, ctx.organizationId),
        eq(entities.id, input.entityId),
        entityScope(ctx.member, entities.id),
      ),
    )
  if (!entity) throw notFound()
  // The project being edited must be in the viewer's scope too (else NOT_FOUND, as everywhere).
  if (input.projectId) await loadProject(ctx.db, ctx, input.projectId)
  const where = and(
    eq(members.organizationId, ctx.organizationId),
    canManage(input.entityId, input.projectId ?? null),
    input.q ? ilike(users.name, likePattern(input.q)) : undefined,
  )
  const { limit, offset } = pageOffset(input)
  const [rows, [count]] = await runQueries(ctx.db, [
    () =>
      ctx.db
        .select({ memberId: members.id, name: users.name, roleName: roles.name })
        .from(members)
        .innerJoin(users, eq(users.id, members.userId))
        .innerJoin(
          roles,
          and(eq(roles.id, members.roleId), eq(roles.organizationId, members.organizationId)),
        )
        .where(where)
        .orderBy(asc(sql`lower(${users.name})`), asc(members.id))
        .limit(limit)
        .offset(offset),
    () =>
      ctx.db
        .select({ n: sql<number>`count(*)::int` })
        .from(members)
        .innerJoin(users, eq(users.id, members.userId))
        .where(where),
  ])
  return toPage(rows, input, count?.n ?? 0)
}
