import { addDays, lagosTodayIso } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import {
  auditEvents,
  materialRates,
  materialRequestLines,
  materialRequests,
  purchaseOrders,
} from '@/db/schema'
import { createMemoryStorage } from '@/storage/memory-driver'
import { uniqueSuffix } from '@/test/db'
import {
  createApprovalRule,
  createBoqItem,
  createEntity,
  createMaterial,
  createMaterialRequest,
  createMember,
  createOrganization,
  createProject,
  createVendor,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'

// More real commits on separate pool connections (plan §12 concurrency), beyond
// purchasing.concurrency.test.ts: a request's lines converted by two POs at once, a conversion
// racing the request's cancel, two sends of one PO, and two approvers landing the last approval
// together. Each test makes its own organization.

const deliverBy = () => addDays(lagosTodayIso(), 5)

async function freshOrg() {
  const org = await createOrganization(db, { name: `Race Two ${uniqueSuffix()}`.slice(0, 80) })
  const entity = await createEntity(db, org, { name: 'Victoria Gardens Dev. Ltd' })
  const kunle = await createMember(db, org, { role: 'project_manager', name: 'Kunle Ojo' })
  const aisha = await createMember(db, org, { role: 'finance', name: 'Aisha Bello' })
  const chidi = await createMember(db, org, { role: 'finance', name: 'Chidi Okoro' })
  const project = await createProject(db, org, { entityId: entity.id, status: 'in_construction' })
  const material = await createMaterial(db, org)
  const items = await db.transaction(async (tx) => [
    await createBoqItem(tx, org, project, {
      phase: 'substructure',
      description: 'Cement 42.5R',
      quantity: '18400',
      rate: '8600',
      materialId: material.id,
    }),
    await createBoqItem(tx, org, project, {
      phase: 'substructure',
      description: 'Sharp sand',
      unit: 'tonne',
      quantity: '500',
      rate: '18000',
    }),
  ])
  const vendor = await createVendor(db, org)
  const storage = createMemoryStorage()
  const as = (user: typeof kunle.user) =>
    clientAs(db, user, { activeOrganizationId: org.id, storage }).client
  return { org, project, items, vendor, kunle, aisha, chidi, as }
}
type Fresh = Awaited<ReturnType<typeof freshOrg>>

const outcome = (r: PromiseSettledResult<unknown>) =>
  r.status === 'fulfilled'
    ? 'ok'
    : `${(r.reason as { code?: string }).code}:${(r.reason as { data?: { reason?: string } }).data?.reason ?? ''}`

async function requestLine(w: Fresh) {
  const mr = await createMaterialRequest(db, w.org, w.project, {
    lines: [{ boqItemId: w.items[0]?.id }],
    neededBy: deliverBy(),
  })
  return mr.lines[0]?.id
}

function poFor(w: Fresh, requestLineId: string, itemIndex: number, quantity = '10') {
  const item = w.items[itemIndex]
  return w.as(w.kunle.user).projects.po.create({
    projectId: w.project.id,
    vendorId: w.vendor.id,
    deliverBy: deliverBy(),
    lines: [
      {
        requestLineId,
        boqItemId: item?.id,
        phaseId: w.project.phaseOf('substructure').id,
        description: itemIndex === 0 ? 'Cement 42.5R' : 'Sharp sand',
        unit: itemIndex === 0 ? 'bag' : 'tonne',
        quantity,
        rate: '9800',
      },
    ],
  })
}

// Each test commits a fresh organization on the shared pool: generous under a loaded suite run.
const RACES = { timeout: 30_000 }

describe('a request’s lines under concurrent conversions', RACES, () => {
  it('lets two POs take different lines of one request at once, leaving it ordered', async () => {
    const w = await freshOrg()
    const mr = await createMaterialRequest(db, w.org, w.project, {
      lines: w.items.map((i) => ({ boqItemId: i.id })),
      neededBy: deliverBy(),
    })
    const [a, b] = mr.lines
    const results = await Promise.allSettled([poFor(w, a?.id ?? '', 0), poFor(w, b?.id ?? '', 1)])
    expect(results.map(outcome)).toEqual(['ok', 'ok'])
    const [request] = await db.select().from(materialRequests).where(eq(materialRequests.id, mr.id))
    expect(request?.status).toBe('ordered')
  })

  it('never leaves a cancelled request with a line on a PO, whoever wins the race', async () => {
    const w = await freshOrg()
    const mr = await createMaterialRequest(db, w.org, w.project, {
      lines: [{ boqItemId: w.items[0]?.id }],
      neededBy: deliverBy(),
    })
    const results = await Promise.allSettled([
      poFor(w, mr.lines[0]?.id ?? '', 0),
      w
        .as(w.kunle.user)
        .projects.requests.cancel({ id: mr.id, reason: 'Ordered by phone instead' }),
    ])
    const [request] = await db.select().from(materialRequests).where(eq(materialRequests.id, mr.id))
    const [line] = await db
      .select()
      .from(materialRequestLines)
      .where(eq(materialRequestLines.requestId, mr.id))
    // Either the PO won (request ordered, line on the PO, cancel refused) or the cancel won
    // (request cancelled, line free, PO refused). Never both.
    if (request?.status === 'cancelled') {
      expect(line?.purchaseOrderLineId).toBeNull()
      expect(outcome(results[0] as PromiseSettledResult<unknown>)).not.toBe('ok')
    } else {
      expect(request?.status).toBe('ordered')
      expect(line?.purchaseOrderLineId).not.toBeNull()
      expect(outcome(results[1] as PromiseSettledResult<unknown>)).not.toBe('ok')
    }
  })
})

describe('approvals landing at the same time', RACES, () => {
  async function waitingPo(w: Fresh) {
    await createApprovalRule(db, w.org, {
      actionKey: 'projects.po.approve',
      minAmount: '1000000.00',
      steps: [['finance']],
    })
    const kunle = w.as(w.kunle.user)
    const po = await poFor(w, (await requestLine(w)) ?? '', 0, '200')
    const sent = await kunle.projects.po.send({
      id: po.id,
      expectedVersion: po.version,
      reason: 'Pour next week',
    })
    return { po, requestId: sent.po.waiting?.requestId ?? '' }
  }

  it('approves once when two Finance members decide the last step together', async () => {
    const w = await freshOrg()
    const { po, requestId } = await waitingPo(w)
    const decide = (user: typeof w.aisha.user) =>
      w.as(user).approvals.decide({ requestId, decision: 'approve' })
    const results = await Promise.allSettled([decide(w.aisha.user), decide(w.chidi.user)])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const [row] = await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, po.id))
    expect(row?.status).toBe('approved')
    const approvals = await db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.organizationId, w.org.id),
          eq(auditEvents.action, 'projects.po.approved'),
        ),
      )
    expect(approvals).toHaveLength(1)
    const rates = await db.select().from(materialRates).where(eq(materialRates.source, 'po'))
    expect(rates.filter((r) => r.organizationId === w.org.id)).toHaveLength(1)
  })

  it('sends a PO once when two sends race: one request, one refusal', async () => {
    const w = await freshOrg()
    await createApprovalRule(db, w.org, {
      actionKey: 'projects.po.approve',
      minAmount: '1000000.00',
      steps: [['finance']],
    })
    const po = await poFor(w, (await requestLine(w)) ?? '', 0, '200')
    const send = () =>
      w.as(w.kunle.user).projects.po.send({
        id: po.id,
        expectedVersion: po.version,
        reason: 'Pour next week',
      })
    const results = await Promise.allSettled([send(), send()])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.map(outcome).filter((o) => o !== 'ok')[0]).toMatch(/^CONFLICT:/)
  })
})
