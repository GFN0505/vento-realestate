import type { managerOptionsInput } from '@vento/shared'
import { and, asc, eq, ilike, type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { entityScope } from '@/access/entity-scope'
import type { DbOrTx } from '@/db/client'
import { qualified } from '@/db/qualified'
import { runQueries } from '@/db/run-queries'
import { entities, members, roles, users } from '@/db/schema'
import { badRequest, notFound } from '@/lib/errors'
import { likePattern } from '@/lib/like'
import { pageOffset, toPage } from '@/lib/paginate'

// Who may manage a project (plan §5): an active member whose role can edit Projects and whose
// companies include the project's.

/** Members who may manage a project under `entityId` (correlated on `members`). */
function canManage(entityId: string): SQL {
  const id = qualified(members.id)
  return sql`${qualified(members.status)} = 'active'
    and exists (select 1 from role_permissions rp
      where rp.role_id = ${qualified(members.roleId)} and rp.module = 'projects'
        and rp.action = 'edit')
    and (not exists (select 1 from member_entity_limits l where l.member_id = ${id})
      or exists (select 1 from member_entity_limits l
        where l.member_id = ${id} and l.entity_id = ${entityId}))`
}

/** BAD_REQUEST `manager_unavailable` unless this member may manage a project of `entity`. */
export async function assertManager(
  db: DbOrTx,
  organizationId: string,
  memberId: string,
  entity: { id: string; name: string },
): Promise<void> {
  if (!(await mayManage(db, organizationId, memberId, entity.id))) {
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
): Promise<boolean> {
  const [row] = await db
    .select({ id: members.id })
    .from(members)
    .where(
      and(
        eq(members.organizationId, organizationId),
        eq(members.id, memberId),
        canManage(entityId),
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
  const where = and(
    eq(members.organizationId, ctx.organizationId),
    canManage(input.entityId),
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
