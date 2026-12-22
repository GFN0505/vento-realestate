import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { reservations, subscriptions, units } from '@/db/schema'
import { uniqueSuffix } from '@/test/db'
import {
  createArea,
  createBuyer,
  createEntity,
  createMember,
  createOrganization,
  createPlanTemplate,
  createProject,
  createUnits,
  createUnitType,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { soldRow, stage } from './register-import.test-world'

// Real commits on separate pool connections: an Import or Undo racing other writes.

async function freshWorld() {
  const org = await createOrganization(db, { name: `Race register ${uniqueSuffix()}`.slice(0, 80) })
  const entity = await createEntity(db, org, { name: 'Victoria Gardens Dev. Ltd' })
  const project = await createProject(db, org, {
    entityId: entity.id,
    name: 'Victoria Gardens Phase 2',
    status: 'in_construction',
  })
  await createArea(db, org, project, 'Block A')
  await createArea(db, org, project, 'Block B')
  const type = await createUnitType(db, org, project, { name: '3-bed terrace' })
  await createPlanTemplate(db, org, {
    name: '24 months',
    depositMinPercent: '30.00',
    maxMonths: 24,
  })
  const { units: existing } = await createUnits(db, org, project, { type, numbers: ['A-01'] })
  const chidi = await createBuyer(db, org, { name: 'Chidi Eze', phone: '+447911123456' })
  const grace = await createMember(db, org, { role: 'sales', name: 'Grace Umeh' })
  const client = (user = org.owner) => clientAs(db, user, { activeOrganizationId: org.id }).client
  return { org, project, a01: existing[0]?.id ?? '', chidi, grace, client }
}

const outcome = (r: PromiseSettledResult<unknown>) =>
  r.status === 'fulfilled'
    ? 'ok'
    : `${(r.reason as { code?: string }).code}:${(r.reason as { data?: { reason?: string } }).data?.reason ?? ''}`

async function staged(w: Awaited<ReturnType<typeof freshWorld>>, sha = 'c') {
  const jobId = await stage(
    w.client(),
    w.project.id,
    [soldRow(1), { ...soldRow(2), unitNumber: 'A-01', block: 'Block A' }],
    { sha: sha.repeat(64) },
  )
  await w.client().sales.registerImport.check({ jobId })
  return jobId
}

describe('sales register imports under concurrent requests', () => {
  it('imports once when Import is pressed twice', async () => {
    const w = await freshWorld()
    const jobId = await staged(w)
    const results = await Promise.allSettled([
      w.client().sales.registerImport.commit({ jobId }),
      w.client().sales.registerImport.commit({ jobId }),
    ])
    expect(results.map(outcome).sort()).toEqual(['CONFLICT:job_not_staged', 'ok'])
    const [n] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(subscriptions)
      .where(eq(subscriptions.organizationId, w.org.id))
    expect(n?.n).toBe(2)
  })

  it('lets exactly one of an Import and a reservation of the same unit win', async () => {
    const w = await freshWorld()
    const jobId = await staged(w)
    const [imported, held] = await Promise.allSettled([
      w.client().sales.registerImport.commit({ jobId }),
      w.client(w.grace.user).sales.reservations.create({
        unitId: w.a01,
        buyer: { contactId: w.chidi.id },
      }),
    ])
    const outcomes = [outcome(imported), outcome(held)]
    expect(outcomes).toContain('ok')
    expect(outcomes.filter((o) => o === 'ok')).toHaveLength(1)
    const [unit] = await db
      .select({ status: units.status })
      .from(units)
      .where(and(eq(units.organizationId, w.org.id), eq(units.id, w.a01)))
    const holds = await db
      .select({ id: reservations.id })
      .from(reservations)
      .where(and(eq(reservations.organizationId, w.org.id), eq(reservations.unitId, w.a01)))
    if (outcome(imported) === 'ok') {
      expect(unit?.status).toBe('subscribed')
      expect(holds).toHaveLength(0)
    } else {
      expect(outcome(imported)).toBe('CONFLICT:rows_changed')
      expect(unit?.status).toBe('reserved')
    }
  })

  it('lets exactly one of an Undo and a KYC save on a buyer it added win', async () => {
    for (let i = 0; i < 3; i++) {
      const w = await freshWorld()
      const jobId = await staged(w, String(i))
      await w.client().sales.registerImport.commit({ jobId })
      const [sub] = await db
        .select({ contactId: subscriptions.contactId })
        .from(subscriptions)
        .where(
          and(
            eq(subscriptions.organizationId, w.org.id),
            eq(subscriptions.importJobId, jobId),
            sql`${subscriptions.contactId} <> ${w.chidi.id}`,
          ),
        )
      const [undone, saved] = await Promise.allSettled([
        w.client().sales.registerImport.undo({ jobId }),
        w.client().sales.kyc.save({
          contactId: sub?.contactId ?? '',
          expectedVersion: 1,
          occupation: 'Banker',
        }),
      ])
      const pair = [outcome(undone), outcome(saved)]
      expect([
        ['ok', 'NOT_FOUND:'],
        ['CONFLICT:import_used', 'ok'],
      ]).toContainEqual(pair)
    }
  })
})
