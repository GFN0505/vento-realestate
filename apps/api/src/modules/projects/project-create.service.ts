import {
  type createProjectInput,
  inPhaseOrder,
  PHASE_LABELS,
  PROJECT_PHASES,
  type ProjectDetail,
  type ProjectPhase,
  suggestPhaseDates,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { z } from 'zod'
import { assertModulePermission } from '@/access/assert-permission'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { members, projectAreas, projectPhases, projects, users } from '@/db/schema'
import { forbidden, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { loadActiveEntity } from '@/modules/land/land-access'
import { assertWithinLimit } from '@/platform/limits'
import { projectTarget } from './project-access'
import { assertManager, mayManage } from './project-manager'
import { projectDetail } from './project-read'
import { assertNameFree, insertLink, lockLinkableParcels, nameRace } from './project-writes'

// New project (plan §4): the project, its phases, areas and parcel links in one transaction,
// within the plan's limit. A bad parcel rolls everything back.

type CreateInput = z.output<typeof createProjectInput>

type PhasePlan = { phase: ProjectPhase; plannedStartOn: string | null; plannedEndOn: string | null }

/** The phases asked for, or all eight with dates suggested from the project's (if it has them). */
export function phasesToCreate(input: CreateInput): PhasePlan[] {
  if (input.phases) {
    return inPhaseOrder(
      input.phases.map((p) => ({
        phase: p.phase,
        plannedStartOn: p.plannedStartOn ?? null,
        plannedEndOn: p.plannedEndOn ?? null,
      })),
    )
  }
  if (input.plannedStartOn && input.plannedHandoverOn) {
    return suggestPhaseDates(input.plannedStartOn, input.plannedHandoverOn, [...PROJECT_PHASES])
  }
  return PROJECT_PHASES.map((phase) => ({ phase, plannedStartOn: null, plannedEndOn: null }))
}

/** The chosen manager (must exist here: NOT_FOUND, then may manage), or the creator if they may. */
async function chooseManager(
  tx: DbOrTx,
  ctx: ServiceContext,
  chosen: string | null | undefined,
  entity: { id: string; name: string },
): Promise<{ memberId: string; name: string } | null> {
  const memberId = chosen ?? ctx.member.id
  const [row] = await tx
    .select({ memberId: members.id, name: users.name })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(and(eq(members.organizationId, ctx.organizationId), eq(members.id, memberId)))
  if (!row) throw notFound()
  if (chosen) {
    await assertManager(tx, ctx.organizationId, memberId, entity, null)
    return row
  }
  return (await mayManage(tx, ctx.organizationId, memberId, entity.id, null)) ? row : null
}

/**
 * A member limited to chosen projects can't add one: it would sit outside their limit and vanish
 * on save (decision 0030). The web hides New project for them.
 */
export function assertMayCreateProjects(ctx: Pick<ServiceContext, 'member'>): void {
  if (ctx.member.projectIds !== null) {
    throw forbidden(
      'project_limit_create',
      "Your access is limited to chosen projects, so you can't add new ones. Ask your organization owner.",
    )
  }
}

export async function createProject(
  ctx: ServiceContext,
  input: CreateInput,
): Promise<ProjectDetail> {
  assertMayCreateProjects(ctx)
  // Linking needs Land & title view too; refused before anything opens (who to ask, by name).
  if (input.parcelIds.length > 0) {
    await assertModulePermission(ctx, 'land', 'view', 'link parcels to projects')
  }
  return ctx.db.transaction(async (tx) => {
    const entity = await loadActiveEntity(tx, ctx, input.entityId)
    await assertWithinLimit(tx, ctx, 'projects', 1)
    await assertNameFree(tx, ctx, input.name)
    const manager = await chooseManager(tx, ctx, input.managerMemberId, entity)
    const phases = phasesToCreate(input)
    const [row] = await tx
      .insert(projects)
      .values({
        organizationId: ctx.organizationId,
        entityId: entity.id,
        name: input.name,
        type: input.type,
        state: input.state,
        lga: input.lga,
        area: input.area,
        plannedStartOn: input.plannedStartOn ?? null,
        plannedHandoverOn: input.plannedHandoverOn ?? null,
        plannedUnits: input.plannedUnits ?? null,
        managerMemberId: manager?.memberId ?? null,
        createdByUserId: ctx.user.id,
      })
      .returning({ id: projects.id })
      .catch((e: unknown) => {
        throw nameRace(e)
      })
    if (!row) throw new Error('Project insert failed')
    const project = { id: row.id, name: input.name, entityId: entity.id }
    await tx
      .insert(projectPhases)
      .values(phases.map((p) => ({ organizationId: ctx.organizationId, projectId: row.id, ...p })))
    if (input.areas.length > 0) {
      await tx.insert(projectAreas).values(
        input.areas.map((name, sortOrder) => ({
          organizationId: ctx.organizationId,
          projectId: row.id,
          name,
          sortOrder,
        })),
      )
    }
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'projects.project.created',
      actor: actorOf(ctx),
      target: projectTarget(project),
      after: {
        name: input.name,
        type: input.type,
        state: input.state,
        lga: input.lga,
        area: input.area,
        plannedStartOn: input.plannedStartOn ?? null,
        plannedHandoverOn: input.plannedHandoverOn ?? null,
        plannedUnits: input.plannedUnits ?? null,
        manager: manager?.name ?? null,
        areas: input.areas,
        phases: phases.map((p) => PHASE_LABELS[p.phase]),
      },
      metadata: { entityId: entity.id },
    })
    const parcels = await lockLinkableParcels(tx, ctx, input.parcelIds)
    for (const parcel of parcels) await insertLink(tx, ctx, project, parcel)
    return projectDetail(tx, ctx, row.id)
  })
}
