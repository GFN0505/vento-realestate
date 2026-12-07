import { addDays, lagosTodayIso } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { priceLists, units } from '@/db/schema'
import { uniqueSuffix } from '@/test/db'
import {
  createApprovalRule,
  createArea,
  createEncumbrance,
  createEntity,
  createMember,
  createOrganization,
  createParcel,
  createProject,
  createUnitType,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'

// Real commits on separate pool connections (plan §11 "Concurrency"): every Sales write locks the
// project first, so writes to one project run one at a time and the loser sees the winner's work.

const RACES = { timeout: 30_000 }

const outcome = (r: PromiseSettledResult<unknown>) =>
  r.status === 'fulfilled'
    ? 'ok'
    : `${(r.reason as { code?: string }).code}:${(r.reason as { data?: { reason?: string } }).data?.reason ?? ''}`

async function freshOrg() {
  const org = await createOrganization(db, { name: `Race units ${uniqueSuffix()}`.slice(0, 80) })
  const entity = await createEntity(db, org, { name: 'Victoria Gardens Dev. Ltd' })
  const grace = await createMember(db, org, { role: 'sales', name: 'Grace Umeh' })
  const kunle = await createMember(db, org, { role: 'project_manager', name: 'Kunle Ojo' })
  const aisha = await createMember(db, org, { role: 'finance', name: 'Aisha Bello' })
  const project = await createProject(db, org, { entityId: entity.id, status: 'in_construction' })
  const blockA = await createArea(db, org, project, 'Block A')
  const type = await createUnitType(db, org, project)
  const as = (user: typeof grace.user) =>
    clientAs(db, user, { activeOrganizationId: org.id }).client
  return { org, entity, project, blockA, type, grace, kunle, aisha, as }
}

describe('sales writes under concurrent requests', RACES, () => {
  it('adds the union of two overlapping runs once, each reporting its skips', async () => {
    const w = await freshOrg()
    const run = (from: string, to: string) =>
      w.as(w.grace.user).sales.units.bulkCreate({
        projectId: w.project.id,
        rows: [{ from, to, typeId: w.type.id }],
      })
    const [a, b] = await Promise.all([run('A-01', 'A-20'), run('A-11', 'A-30')])
    expect(a.created + b.created).toBe(30)
    expect(a.skipped.length + b.skipped.length).toBe(10)
    const rows = await db.select().from(units).where(eq(units.projectId, w.project.id))
    expect(rows).toHaveLength(30)
  })

  it('makes one of send and update of the same draft stale', async () => {
    const w = await freshOrg()
    const client = w.as(w.grace.user)
    const list = await client.sales.priceLists.create({
      projectId: w.project.id,
      name: 'Phase 3 prices',
      effectiveFrom: addDays(lagosTodayIso(), 30),
      prices: [{ typeId: w.type.id, price: '92000000' }],
    })
    const results = await Promise.allSettled([
      client.sales.priceLists.send({ id: list.id, expectedVersion: list.version }),
      client.sales.priceLists.update({
        id: list.id,
        expectedVersion: list.version,
        name: 'Phase 3 prices',
        effectiveFrom: addDays(lagosTodayIso(), 31),
        prices: [{ typeId: w.type.id, price: '93000000' }],
      }),
    ])
    // Without a rule the send approves at once: an update after it finds approved prices, a
    // send after the update finds a newer version.
    const [sent, updated] = results.map(outcome)
    expect([
      ['ok', 'CONFLICT:prices_locked'],
      ['CONFLICT:stale', 'ok'],
    ]).toContainEqual([sent, updated])
  })

  it('lets one of two approvers deciding the same list at once approve it; the other is told', async () => {
    const w = await freshOrg()
    await createApprovalRule(db, w.org, {
      actionKey: 'sales.price_list.approve',
      steps: [['finance']],
    })
    const bola = await createMember(db, w.org, { role: 'finance', name: 'Bola Ade' })
    const client = w.as(w.grace.user)
    const list = await client.sales.priceLists.create({
      projectId: w.project.id,
      name: 'Phase 3 prices',
      effectiveFrom: addDays(lagosTodayIso(), 30),
      prices: [{ typeId: w.type.id, price: '92000000' }],
    })
    const out = await client.sales.priceLists.send({
      id: list.id,
      expectedVersion: list.version,
      reason: 'New phase',
    })
    const requestId = out.list.waiting?.requestId ?? ''
    const decide = (user: typeof bola.user) =>
      w.as(user).approvals.decide({ requestId, decision: 'approve' })
    const results = await Promise.allSettled([decide(w.aisha.user), decide(bola.user)])
    expect(results.map(outcome).filter((o) => o === 'ok')).toHaveLength(1)
    const approved = await db
      .select()
      .from(priceLists)
      .where(and(eq(priceLists.projectId, w.project.id), eq(priceLists.status, 'approved')))
    expect(approved.map((l) => l.name)).toEqual(['Phase 3 prices'])
  })

  it('serialises unlinking a blocked parcel with adding units, in both orders', async () => {
    for (const unlinkFirst of [true, false]) {
      const w = await freshOrg()
      const plot = await createParcel(db, w.org, { entityId: w.entity.id })
      await db.execute(sql`insert into project_parcels (organization_id, project_id, parcel_id,
        linked_by_user_id) values (${w.org.id}, ${w.project.id}, ${plot.id}, ${w.org.owner.id})`)
      await createEncumbrance(db, w.org, plot, { type: 'caveat' })
      const owner = w.as(w.org.owner)
      const unlink = () =>
        owner.projects.parcels.unlink({ projectId: w.project.id, parcelId: plot.id })
      const add = () =>
        owner.sales.units.bulkCreate({
          projectId: w.project.id,
          rows: [{ from: 'A-01', to: 'A-05', typeId: w.type.id }],
        })
      const [u, a] = unlinkFirst
        ? (await Promise.allSettled([unlink(), add()])).map(outcome)
        : (await Promise.allSettled([add(), unlink()])).map(outcome).reverse()
      // The project lock orders them: unlinked before the units came, or refused after.
      expect([
        ['ok', 'ok'],
        ['CONFLICT:parcel_blocks_units', 'ok'],
      ]).toContainEqual([u, a])
      const linked = await db.execute<{ n: number }>(
        sql`select count(*)::int as n from project_parcels where project_id = ${w.project.id}`,
      )
      expect(linked.rows[0]?.n).toBe(u === 'ok' ? 0 : 1)
    }
  })

  it('makes an area edit opened before a run that adds a block stale', async () => {
    const w = await freshOrg()
    const before = await w.as(w.kunle.user).projects.get({ id: w.project.id })
    const results = await Promise.allSettled([
      w.as(w.grace.user).sales.units.bulkCreate({
        projectId: w.project.id,
        rows: [{ blockName: 'Block D', from: 'D-01', to: 'D-05', typeId: w.type.id }],
      }),
      w.as(w.kunle.user).projects.update({
        id: w.project.id,
        expectedVersion: before.version,
        areas: [{ id: w.blockA.id, name: 'Block A' }, { name: 'Block E' }],
      }),
    ])
    const [run, edit] = results.map(outcome)
    expect(run).toBe('ok')
    // The edit either ran first (and the run then added Block D after it), or it's stale.
    expect(['ok', 'CONFLICT:stale']).toContain(edit)
    const p = await w.as(w.kunle.user).projects.get({ id: w.project.id })
    expect(p.areas.map((a) => a.name)).toContain('Block D')
  })
})
