import { type Checklist, hasPermission } from '@vento/shared'
import { and, eq, type SQL, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { rawTimestamp } from '@/db/raw'
import { members } from '@/db/schema'
import { lagosIsoDate } from '@/lib/format'
import { projectScope } from '@/modules/projects/project-access'
import {
  CHECKLIST_ITEMS,
  type ChecklistEntry,
  type ChecklistFacts,
  evaluateChecklist,
} from './items'

type FactsRow = {
  has_entity: boolean | null
  first_entity_name: string | null
  entity_count: number
  single_company_confirmed: boolean | null
  other_members: number
  first_other_name: string | null
  invited_people: number
  has_project: boolean | null
  first_project_name: string | null
  unit_count: number
  unit_project_count: number
  units_project_id: string | null
  units_project_name: string | null
  books_companies: number
  books_started: number
  unstarted_id: string | null
  unstarted_name: string | null
  paystack_companies: number
  paystack_connected: number
  unconnected_id: string | null
  unconnected_name: string | null
  viewer_two_step_on: boolean | null
  hidden_at: Date | string | null
  completed_at: Date | string | null
}

/** A viewer limited to some entities only ever reads names inside their limit. */
function withinViewerLimit(ctx: ServiceContext, column = sql`id`): SQL {
  const limit = ctx.member.entityIds
  if (limit === null) return sql``
  if (!limit.length) return sql` and false`
  return sql` and ${column} in (${sql.join(
    limit.map((id) => sql`${id}::uuid`),
    sql`, `,
  )})`
}

/** A company `e` with an offered or active naira sale (who would get virtual accounts). */
const openNairaSale = sql`exists (select 1 from subscriptions s
  where s.organization_id = e.organization_id and s.entity_id = e.id
    and s.status in ('offered', 'active') and s.currency = 'NGN')`

/** A company `e` with a live Paystack connection. */
const livePaystack = sql`exists (select 1 from paystack_connections pk
  where pk.organization_id = e.organization_id and pk.entity_id = e.id and pk.status = 'live')`

/** Everything the items read, counted in the active organization only, in one statement. */
async function loadFacts(ctx: ServiceContext) {
  const org = ctx.organizationId
  const result = await ctx.db.execute<FactsRow>(sql`
    select
      exists (select 1 from entities where organization_id = ${org} and status = 'active')
        as has_entity,
      (select name from entities where organization_id = ${org} and status = 'active'${withinViewerLimit(ctx)}
        order by created_at, id limit 1) as first_entity_name,
      (select count(*) from entities where organization_id = ${org})::int as entity_count,
      (select single_company_confirmed_at is not null from organizations where id = ${org})
        as single_company_confirmed,
      (select count(*) from members where organization_id = ${org} and status = 'active'
        and user_id <> ${ctx.user.id})::int as other_members,
      (select u.name from members o join users u on u.id = o.user_id
        where o.organization_id = ${org} and o.status = 'active' and o.user_id <> ${ctx.user.id}
        order by o.joined_at, o.id limit 1) as first_other_name,
      (select count(distinct email) from invitations where organization_id = ${org})::int
        as invited_people,
      -- projectScope: a member limited to projects sees and names only theirs (decision 0030).
      exists (select 1 from projects where ${projectScope(ctx)}) as has_project,
      (select name from projects where ${projectScope(ctx)}
        order by created_at, id limit 1) as first_project_name,
      -- Sales slice 1: live units in scope, and the project the units item names.
      (select count(*) from units u join projects on projects.organization_id = u.organization_id
        and projects.id = u.project_id
        where ${projectScope(ctx)} and u.archived_at is null)::int as unit_count,
      (select count(distinct u.project_id) from units u
        join projects on projects.organization_id = u.organization_id and projects.id = u.project_id
        where ${projectScope(ctx)} and u.archived_at is null)::int as unit_project_count,
      fp.id as units_project_id, fp.name as units_project_name,
      -- Finance slice 3: companies in scope and their books (no books row = not started).
      (select count(*) from entities where organization_id = ${org} and status = 'active'${withinViewerLimit(ctx)})::int
        as books_companies,
      (select count(*) from entities e join books_settings b on b.organization_id = e.organization_id
        and b.entity_id = e.id
        where e.organization_id = ${org} and e.status = 'active' and b.started_at is not null${withinViewerLimit(ctx, sql`e.id`)})::int
        as books_started,
      uc.id as unstarted_id, uc.name as unstarted_name,
      -- Finance slice 11: companies in scope with an open naira sale, and those connected.
      (select count(*) from entities e where e.organization_id = ${org} and e.status = 'active'${withinViewerLimit(ctx, sql`e.id`)}
        and ${openNairaSale})::int as paystack_companies,
      (select count(*) from entities e where e.organization_id = ${org} and e.status = 'active'${withinViewerLimit(ctx, sql`e.id`)}
        and ${openNairaSale} and ${livePaystack})::int as paystack_connected,
      pc.id as unconnected_id, pc.name as unconnected_name,
      (select two_factor_enabled from users where id = ${ctx.user.id}) as viewer_two_step_on,
      m.checklist_hidden_at as hidden_at, m.checklist_completed_at as completed_at
    from members m
    left join lateral (
      select projects.id, projects.name from projects
      where ${projectScope(ctx)} and projects.archived_at is null
      order by exists (select 1 from units u where u.organization_id = projects.organization_id
          and u.project_id = projects.id and u.archived_at is null) desc,
        projects.created_at, projects.id
      limit 1
    ) fp on true
    left join lateral (
      select e.id, e.name from entities e
      where e.organization_id = ${org} and e.status = 'active'${withinViewerLimit(ctx, sql`e.id`)}
        and not exists (select 1 from books_settings b where b.organization_id = e.organization_id
          and b.entity_id = e.id and b.started_at is not null)
      order by e.created_at, e.id
      limit 1
    ) uc on true
    left join lateral (
      select e.id, e.name from entities e
      where e.organization_id = ${org} and e.status = 'active'${withinViewerLimit(ctx, sql`e.id`)}
        and ${openNairaSale} and not ${livePaystack}
      order by e.created_at, e.id
      limit 1
    ) pc on true
    where m.organization_id = ${org} and m.id = ${ctx.member.id}
  `)
  const row = result.rows[0]
  const facts: ChecklistFacts = {
    organizationName: ctx.organizationName,
    hasEntity: Boolean(row?.has_entity),
    firstEntityName: row?.first_entity_name ?? null,
    entityCount: row?.entity_count ?? 0,
    singleCompanyConfirmed: Boolean(row?.single_company_confirmed),
    viewerTwoStepOn: Boolean(row?.viewer_two_step_on),
    otherMembers: row?.other_members ?? 0,
    firstOtherName: row?.first_other_name ?? null,
    invitedPeople: row?.invited_people ?? 0,
    hasProject: Boolean(row?.has_project),
    firstProjectName: row?.first_project_name ?? null,
    unitCount: row?.unit_count ?? 0,
    unitProjectCount: row?.unit_project_count ?? 0,
    firstUnitsProject:
      row?.units_project_id && row.units_project_name
        ? { id: row.units_project_id, name: row.units_project_name }
        : null,
    booksCompanies: row?.books_companies ?? 0,
    booksStarted: row?.books_started ?? 0,
    firstUnstartedCompany:
      row?.unstarted_id && row.unstarted_name
        ? { id: row.unstarted_id, name: row.unstarted_name }
        : null,
    paystackCompanies: row?.paystack_companies ?? 0,
    paystackConnected: row?.paystack_connected ?? 0,
    firstUnconnectedCompany:
      row?.unconnected_id && row.unconnected_name
        ? { id: row.unconnected_id, name: row.unconnected_name }
        : null,
  }
  return {
    facts,
    hiddenAt: rawTimestamp(row?.hidden_at),
    completedAt: rawTimestamp(row?.completed_at),
  }
}

const ownRow = (ctx: ServiceContext) =>
  and(eq(members.organizationId, ctx.organizationId), eq(members.id, ctx.member.id))

// Checklist state is the person's view of Home, not a change to the member: updated_at stays
// put, as for last active.
const keepUpdatedAt = { updatedAt: sql`${members.updatedAt}` }

/**
 * The Home card. When everything is done the card stays for the rest of that Lagos day, then
 * goes; an item that opens again (a later brick adds one) brings it back, unless the person hid
 * it. Writes only when the all-done state flips.
 */
export async function getChecklist(
  ctx: ServiceContext,
  now = new Date(),
  registry: readonly ChecklistEntry[] = CHECKLIST_ITEMS,
): Promise<Checklist> {
  const { facts, hiddenAt, completedAt } = await loadFacts(ctx)
  const items = evaluateChecklist(registry, (key) => ctx.features.has(key), facts, {
    allEntities: ctx.member.entityIds === null,
    setsUpProjects:
      (ctx.member.roleKey === 'owner' || ctx.member.roleKey === 'admin') &&
      hasPermission(ctx.member.permissions, 'projects', 'create'),
    addsUnits: hasPermission(ctx.member.permissions, 'sales', 'create'),
    startsBooks:
      ctx.member.projectIds === null && hasPermission(ctx.member.permissions, 'accounting', 'edit'),
    connectsPaystack:
      ctx.member.projectIds === null && hasPermission(ctx.member.permissions, 'finance', 'edit'),
  })
  const allDone = items.every((i) => i.done)
  let completed = completedAt
  if (allDone && !completed) {
    completed = now
    await ctx.db
      .update(members)
      .set({ checklistCompletedAt: now, ...keepUpdatedAt })
      .where(and(ownRow(ctx), sql`${members.checklistCompletedAt} is null`))
  } else if (!allDone && completed) {
    completed = null
    await ctx.db
      .update(members)
      .set({ checklistCompletedAt: null, ...keepUpdatedAt })
      .where(ownRow(ctx))
  }
  const doneBeforeToday = completed !== null && lagosIsoDate(completed) < lagosIsoDate(now)
  const hidden = hiddenAt !== null
  return { shown: !hidden && !doneBeforeToday, hidden, items, allDone }
}

/** For this person on every device. Not audited: it changes how Home looks, not any data. */
export async function hideChecklist(ctx: ServiceContext): Promise<{ notice: string }> {
  await ctx.db
    .update(members)
    .set({ checklistHiddenAt: new Date(), ...keepUpdatedAt })
    .where(ownRow(ctx))
  return { notice: 'Checklist hidden' }
}

export async function showChecklist(ctx: ServiceContext): Promise<{ notice: string }> {
  await ctx.db
    .update(members)
    .set({ checklistHiddenAt: null, ...keepUpdatedAt })
    .where(ownRow(ctx))
  return { notice: 'Checklist shown' }
}
