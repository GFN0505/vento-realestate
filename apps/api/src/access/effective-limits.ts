import { type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'

// The one place that reads access limit rows (decision 0030, plan §5). A member (or an
// invitation) is limited by company rows (E), project rows (P), both or neither:
//   entityIds  = null when neither; else E, intersected with the companies of P when P exists
//   projectIds = null when no P; else P, archived projects included (they read read-only)
// A project-limited member has no company rows, so any code reading `member_entity_limits` on
// its own would treat them as "all companies". effective-limits.test.ts fails the build if any
// other module reads these tables. Nothing is cached: a change applies on the next request.
//
// The fragments correlate on a member (or invitation) id given as SQL, usually an outer
// column such as `m.id`. Their own aliases start with `xl_` so they never shadow the caller's.

export type LimitHolder = 'member' | 'invitation'

const TABLES = {
  member: {
    entity: sql.raw('member_entity_limits'),
    project: sql.raw('member_project_limits'),
    owner: sql.raw('member_id'),
  },
  invitation: {
    entity: sql.raw('invitation_entity_limits'),
    project: sql.raw('invitation_project_limits'),
    owner: sql.raw('invitation_id'),
  },
} as const

const asUuid = (value: SQL | string): SQL =>
  typeof value === 'string' ? sql`${value}::uuid` : value

function hasEntityRows(id: SQL, holder: LimitHolder): SQL {
  const t = TABLES[holder]
  return sql`exists (select 1 from ${t.entity} xl_e where xl_e.${t.owner} = ${id})`
}

function hasProjectRows(id: SQL, holder: LimitHolder): SQL {
  const t = TABLES[holder]
  return sql`exists (select 1 from ${t.project} xl_p where xl_p.${t.owner} = ${id})`
}

/**
 * `uuid[]`: the companies the holder works in, or null for all. Limited but left with none (an
 * explicit company and projects elsewhere) is '{}', never null.
 */
export function effectiveEntityIdsSql(id: SQL, holder: LimitHolder = 'member'): SQL {
  const t = TABLES[holder]
  return sql`(case when ${hasEntityRows(id, holder)} or ${hasProjectRows(id, holder)}
    then coalesce((
      select array_agg(distinct xl_x.entity_id order by xl_x.entity_id) from (
        select xl_e2.entity_id from ${t.entity} xl_e2
          where xl_e2.${t.owner} = ${id} and not ${hasProjectRows(id, holder)}
        union all
        select xl_pr.entity_id from ${t.project} xl_p2
          join projects xl_pr on xl_pr.organization_id = xl_p2.organization_id
            and xl_pr.id = xl_p2.project_id
          where xl_p2.${t.owner} = ${id}
            and (not ${hasEntityRows(id, holder)} or exists (
              select 1 from ${t.entity} xl_e3
              where xl_e3.${t.owner} = ${id} and xl_e3.entity_id = xl_pr.entity_id))
      ) xl_x), '{}'::uuid[])
    else null end)`
}

/** `uuid[]`: the projects the holder is limited to, or null when not limited to projects. */
export function projectIdsSql(id: SQL, holder: LimitHolder = 'member'): SQL {
  const t = TABLES[holder]
  return sql`(select array_agg(xl_p3.project_id order by xl_p3.project_id)
    from ${t.project} xl_p3 where xl_p3.${t.owner} = ${id})`
}

/** The holder is limited to projects (decision 0030), so it never acts at company level (0060). */
export function isProjectLimitedSql(id: SQL, holder: LimitHolder = 'member'): SQL {
  return hasProjectRows(id, holder)
}

/** No company rows and no project rows: every company, and organization-wide requests. */
export function isOrganizationWideSql(id: SQL, holder: LimitHolder = 'member'): SQL {
  return sql`(not ${hasEntityRows(id, holder)} and not ${hasProjectRows(id, holder)})`
}

/** The holder's effective companies include `entityId` (all companies do). */
export function coversEntitySql(
  id: SQL,
  entityId: SQL | string,
  holder: LimitHolder = 'member',
): SQL {
  // `x = any(null)` is null (all companies → true); `x = any('{}')` is false.
  return sql`coalesce(${asUuid(entityId)} = any(${effectiveEntityIdsSql(id, holder)}), true)`
}

/**
 * The project half of "covers this project": no project rows, or a row for it. Pair it with
 * `coversEntitySql` on the project's company (which may be changing in the same write).
 */
export function coversProjectSql(
  id: SQL,
  projectId: SQL | string,
  holder: LimitHolder = 'member',
): SQL {
  const t = TABLES[holder]
  return sql`(not ${hasProjectRows(id, holder)} or exists (
    select 1 from ${t.project} xl_p4
    where xl_p4.${t.owner} = ${id} and xl_p4.project_id = ${asUuid(projectId)}))`
}

export type NamedRef = { id: string; name: string }
export type NamedProject = NamedRef & { entityId: string }

/** One holder's access, for Team rows, the manage rules and audit. */
export type LimitDetails = {
  /** Effective companies (null = all). */
  entityIds: string[] | null
  projectIds: string[] | null
  /** The company rows themselves, by name. */
  entities: NamedRef[]
  /** The project rows, by name, with each project's company. */
  projects: NamedProject[]
}

export const NO_LIMITS: LimitDetails = {
  entityIds: null,
  projectIds: null,
  entities: [],
  projects: [],
}

type DetailsRow = {
  owner_id: string
  entity_ids: string[] | null
  entities: NamedRef[] | null
  projects: NamedProject[] | null
}

function detailsSql(organizationId: string, holder: LimitHolder, ids: readonly string[]): SQL {
  const t = TABLES[holder]
  const parent = holder === 'member' ? sql.raw('members') : sql.raw('invitations')
  const list = sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  return sql`
    select xl_h.id as owner_id,
      ${effectiveEntityIdsSql(sql`xl_h.id`, holder)} as entity_ids,
      (select json_agg(json_build_object('id', xl_en.id, 'name', xl_en.name)
          order by xl_en.name, xl_en.id)
        from ${t.entity} xl_e5
        join entities xl_en on xl_en.organization_id = xl_e5.organization_id
          and xl_en.id = xl_e5.entity_id
        where xl_e5.${t.owner} = xl_h.id) as entities,
      (select json_agg(json_build_object('id', xl_pj.id, 'name', xl_pj.name,
            'entityId', xl_pj.entity_id) order by xl_pj.name, xl_pj.id)
        from ${t.project} xl_p5
        join projects xl_pj on xl_pj.organization_id = xl_p5.organization_id
          and xl_pj.id = xl_p5.project_id
        where xl_p5.${t.owner} = xl_h.id) as projects
    from ${parent} xl_h
    where xl_h.organization_id = ${organizationId} and xl_h.id in (${list})`
}

/**
 * Limits for these members and invitations of one organization, in one query whatever the mix
 * (Team's page costs the same at any size). Ids are uuids, so the two kinds can't collide. A
 * holder of another organization is simply missing from the map.
 */
export async function loadLimitDetails(
  db: DbOrTx,
  organizationId: string,
  ids: { member?: readonly string[]; invitation?: readonly string[] },
): Promise<Map<string, LimitDetails>> {
  const map = new Map<string, LimitDetails>()
  const parts = (['member', 'invitation'] as const)
    .filter((holder) => ids[holder]?.length)
    .map((holder) => detailsSql(organizationId, holder, ids[holder] ?? []))
  if (!parts.length) return map
  const result = await db.execute<DetailsRow>(sql.join(parts, sql` union all `))
  for (const r of result.rows) {
    const projects = r.projects ?? []
    map.set(r.owner_id, {
      entityIds: r.entity_ids,
      projectIds: projects.length ? projects.map((p) => p.id) : null,
      entities: r.entities ?? [],
      projects,
    })
  }
  return map
}

/** One holder's limits (none when it isn't this organization's). */
export async function limitDetailsOf(
  db: DbOrTx,
  organizationId: string,
  holder: LimitHolder,
  id: string,
): Promise<LimitDetails> {
  return (await loadLimitDetails(db, organizationId, { [holder]: [id] })).get(id) ?? NO_LIMITS
}

/**
 * Active members limited to this project, with their effective companies, sorted by member id.
 * Read before and after a project moves company to tell whose companies moved with it.
 */
export async function projectHolderCompanies(
  db: DbOrTx,
  organizationId: string,
  projectId: string,
): Promise<{ memberId: string; entityIds: string[] | null }[]> {
  const result = await db.execute<{ member_id: string; entity_ids: string[] | null }>(sql`
    select m.id as member_id, ${effectiveEntityIdsSql(sql`m.id`)} as entity_ids
    from member_project_limits h
    join members m on m.organization_id = h.organization_id and m.id = h.member_id
    where h.organization_id = ${organizationId} and h.project_id = ${projectId}::uuid
      and m.status = 'active'
    order by m.id`)
  return result.rows.map((r) => ({ memberId: r.member_id, entityIds: r.entity_ids }))
}

/** Members whose effective companies differ between two reads of projectHolderCompanies. */
export function companiesMoved(
  before: readonly { memberId: string; entityIds: string[] | null }[],
  after: readonly { memberId: string; entityIds: string[] | null }[],
): string[] {
  const was = new Map(before.map((h) => [h.memberId, JSON.stringify(h.entityIds)]))
  return after
    .filter((h) => was.has(h.memberId) && was.get(h.memberId) !== JSON.stringify(h.entityIds))
    .map((h) => h.memberId)
}
