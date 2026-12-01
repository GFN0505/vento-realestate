import {
  addBoqItemInput,
  addDays,
  Decimal,
  lineAmount,
  PROJECT_PHASES,
  type ProjectDetail,
  toMoneyString,
} from '@vento/shared'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { loadMembership, type ServiceContext } from '@/access/context'
import { env } from '@/env'
import { lagosIsoDate } from '@/lib/format'
import { assertLocalOnly } from '@/lib/local-only'
import { addBoqItem } from '@/modules/projects/boq.service'
import { baselineOnConstruction } from '@/modules/projects/budget-writes'
import { createMaterial } from '@/modules/projects/materials.service'
import { projectDetail } from '@/modules/projects/project-read'
import { addRate, withdrawRate } from '@/modules/projects/rates.service'
import { availabilityForOrganization } from '@/platform/snapshot'
import type { Storage } from '@/storage'
import type { DbOrTx } from './client'
import { qualified } from './qualified'
import { materials, projects } from './schema'
import {
  BOQ_SEEDS,
  type BoqSeed,
  type ItemSeed,
  MATERIAL_SEEDS,
  PHASE_ITEMS,
  phaseShare,
  WITHDRAWN_RATE,
} from './seed-costs-data'
import { seedVictoriaGardensBoq } from './seed-costs-import'

// The golden thread's material rates and BoQs (plan §10), written through the real services as
// Kunle Ojo (and the owner, for Victoria Gardens Phase 2's original budget), so the audit trail, budgets, weights and the original budget are exactly what the
// app writes. Run after the projects and the site diary. Safe to run again: a material whose
// name exists keeps its rates, and a project that has a BoQ is skipped.

type Person = { id: string; name: string; email: string }

export type CostsSeedInput = {
  organizationId: string
  /** Kunle Ojo: adds the quotes and the BoQ items, and imports Victoria Gardens Phase 2's. */
  kunle: Person
  /** An owner (Olumide Bankole): keeps Victoria Gardens Phase 2's original budget (decision 0035). */
  owner: Person
  storage: Storage
  /** The run's clock; tests pin it. */
  now?: Date
}

async function contextOf(
  tx: DbOrTx,
  input: CostsSeedInput,
  person: Person = input.kunle,
): Promise<ServiceContext> {
  const membership = await loadMembership(tx, person.id, input.organizationId)
  if (membership?.organizationId !== input.organizationId) {
    throw new Error(`${person.name} is not a member of the seed organization`)
  }
  return {
    db: tx,
    organizationId: input.organizationId,
    organizationName: membership.organizationName,
    user: person,
    member: membership.member,
    sessionId: null,
    features: await availabilityForOrganization(tx, input.organizationId),
    storage: input.storage,
  }
}

/** The library: each missing material with its six months of prices. Returns materials by name. */
async function seedMaterials(
  tx: DbOrTx,
  ctx: ServiceContext,
  today: string,
): Promise<{ byName: Map<string, { id: string; unit: string }>; rates: number }> {
  const existing = await tx
    .select({ id: materials.id, name: materials.name, unit: materials.unit })
    .from(materials)
    .where(and(eq(materials.organizationId, ctx.organizationId), isNull(materials.archivedAt)))
  const byName = new Map(existing.map((m) => [m.name, { id: m.id, unit: m.unit }]))
  let rates = 0
  for (const spec of MATERIAL_SEEDS) {
    if (byName.has(spec.name)) continue
    const m = await createMaterial(ctx, { name: spec.name, unit: spec.unit, group: spec.group })
    byName.set(m.name, { id: m.id, unit: m.unit })
    for (const r of spec.rates) {
      await addRate(
        ctx,
        {
          materialId: m.id,
          rate: toMoneyString(r.rate),
          rateOn: addDays(today, -r.daysAgo),
          supplierName: r.supplier ?? null,
        },
        today,
      )
      rates += 1
    }
    if (spec.name === WITHDRAWN_RATE.material) {
      const wrong = await addRate(
        ctx,
        {
          materialId: m.id,
          rate: toMoneyString(WITHDRAWN_RATE.rate),
          rateOn: addDays(today, -WITHDRAWN_RATE.daysAgo),
          supplierName: WITHDRAWN_RATE.supplier,
        },
        today,
      )
      await withdrawRate(ctx, { id: wrong.id, reason: WITHDRAWN_RATE.reason })
      rates += 1
    }
  }
  return { byName, rates }
}

type Line = {
  description: string
  unit: string
  quantity: string
  rate: string
  materialId?: string
}

/** A phase's lines at the project's scale, then the provisional sum that makes its total exact. */
function phaseLines(
  items: readonly ItemSeed[],
  target: Decimal,
  scale: Decimal,
  library: Map<string, { id: string; unit: string }>,
): Line[] {
  const lines = items.map((item): Line => {
    const spec = item.material ? MATERIAL_SEEDS.find((m) => m.name === item.material) : undefined
    const material = item.material ? library.get(item.material) : undefined
    if (item.material && (!spec || !material)) throw new Error(`No seed material ${item.material}`)
    const quantity = item.lump
      ? '1'
      : new Decimal(item.quantity).times(scale).toDecimalPlaces(3).toFixed(3)
    const rate = spec
      ? spec.boqRate
      : item.lump
        ? toMoneyString(new Decimal(item.rate).times(scale))
        : toMoneyString(item.rate)
    return {
      description: item.description,
      unit: material?.unit ?? item.unit,
      quantity,
      rate,
      ...(material && { materialId: material.id }),
    }
  })
  const used = lines.reduce((a, l) => a.plus(lineAmount(l.quantity, l.rate)), new Decimal(0))
  const rest = target.minus(used)
  if (rest.lte(0)) throw new Error('A seeded phase has no room for its provisional sum')
  return [
    ...lines,
    { description: 'Provisional sum', unit: 'sum', quantity: '1', rate: toMoneyString(rest) },
  ]
}

/** One project's BoQ through addItem, phase by phase in catalog order. Returns items added. */
async function seedBoq(
  ctx: ServiceContext,
  spec: BoqSeed,
  project: ProjectDetail,
  library: Map<string, { id: string; unit: string }>,
): Promise<number> {
  const scale = new Decimal(spec.scale)
  let added = 0
  for (const phase of PROJECT_PHASES) {
    const present = project.phases.find((p) => p.phase === phase)
    if (!present) continue
    const target = new Decimal(spec.total).times(phaseShare(phase)).div(100)
    for (const line of phaseLines(PHASE_ITEMS[phase], target, scale, library)) {
      await addBoqItem(
        ctx,
        addBoqItemInput.parse({ projectId: project.id, phaseId: present.id, ...line }),
      )
      added += 1
    }
  }
  return added
}

/**
 * Parkview started construction before slice 3, so its original budget is kept here as Start
 * construction keeps it (question 7): the same function, with no status moves written to make
 * it look as if construction started again.
 */
async function baselineAtConstruction(
  tx: DbOrTx,
  ctx: ServiceContext,
  project: ProjectDetail,
): Promise<void> {
  if (project.status !== 'in_construction') return
  await baselineOnConstruction(tx, ctx, {
    id: project.id,
    name: project.name,
    entityId: project.entity.id,
  })
}

export async function seedCosts(
  db: DbOrTx,
  input: CostsSeedInput,
): Promise<{ materials: number; rates: number; items: number }> {
  assertLocalOnly({ ...env, CI: process.env.CI })
  const today = lagosIsoDate(input.now ?? new Date())
  return db.transaction(async (tx) => {
    const ctx = await contextOf(tx, input)
    const before = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(materials)
      .where(eq(materials.organizationId, input.organizationId))
    const { byName, rates } = await seedMaterials(tx, ctx, today)
    let items = 0
    for (const spec of BOQ_SEEDS) {
      const [row] = await tx
        .select({
          id: projects.id,
          items: sql<number>`(select count(*)::int from boq_items b
            where b.organization_id = ${qualified(projects.organizationId)}
              and b.project_id = ${qualified(projects.id)})`,
        })
        .from(projects)
        .where(
          and(
            eq(projects.organizationId, input.organizationId),
            eq(projects.name, spec.project),
            isNull(projects.archivedAt),
          ),
        )
      if (!row) throw new Error(`Seed project missing: ${spec.project}`)
      if (row.items > 0) continue
      const project = await projectDetail(tx, ctx, row.id)
      items += await seedBoq(ctx, spec, project, byName)
      if (spec.baselineAtConstruction) {
        await baselineAtConstruction(tx, ctx, await projectDetail(tx, ctx, row.id))
      }
    }
    const [vg] = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(
        and(
          eq(projects.organizationId, input.organizationId),
          eq(projects.name, 'Victoria Gardens Phase 2'),
          isNull(projects.archivedAt),
        ),
      )
    if (!vg) throw new Error('Seed project missing: Victoria Gardens Phase 2')
    items += await seedVictoriaGardensBoq(
      tx,
      ctx,
      await contextOf(tx, input, input.owner),
      await projectDetail(tx, ctx, vg.id),
      input.now ?? new Date(),
    )
    return { materials: byName.size - (before[0]?.n ?? 0), rates, items }
  })
}
