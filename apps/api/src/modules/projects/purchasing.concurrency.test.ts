import { addDays, lagosTodayIso } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { files, purchaseOrders } from '@/db/schema'
import { createMemoryStorage } from '@/storage/memory-driver'
import { uniqueSuffix } from '@/test/db'
import {
  createBoqItem,
  createEntity,
  createMaterialRequest,
  createMember,
  createOrganization,
  createProject,
  createPurchaseOrder,
  createVendor,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'

// Real commits on separate pool connections (plan §12): two POs racing for one request line, two
// drafts racing for a number, and two first downloads of one PDF. Each test makes its own
// organization; dates are a few days ahead of the server's Lagos day, so the time of day can't
// matter.

async function freshOrg() {
  const org = await createOrganization(db, { name: `Race POs ${uniqueSuffix()}`.slice(0, 80) })
  const entity = await createEntity(db, org, { name: 'Victoria Gardens Dev. Ltd' })
  const kunle = await createMember(db, org, { role: 'project_manager', name: 'Kunle Ojo' })
  const project = await createProject(db, org, { entityId: entity.id, status: 'in_construction' })
  // In one transaction: the deferred budget check runs at its commit.
  const item = await db.transaction((tx) =>
    createBoqItem(tx, org, project, {
      phase: 'substructure',
      description: 'Cement 42.5R',
      quantity: '18400',
      rate: '8600',
    }),
  )
  const vendor = await createVendor(db, org)
  const storage = createMemoryStorage()
  const client = () => clientAs(db, kunle.user, { activeOrganizationId: org.id, storage }).client
  return { org, project, item, vendor, client }
}

const outcome = (r: PromiseSettledResult<unknown>) =>
  r.status === 'fulfilled'
    ? 'ok'
    : `${(r.reason as { code?: string }).code}:${(r.reason as { data?: { reason?: string } }).data?.reason ?? ''}`

const deliverBy = () => addDays(lagosTodayIso(), 5)

// Each test commits a fresh organization on the shared pool: generous under a loaded suite run.
const RACES = { timeout: 30_000 }

describe('purchase orders under concurrent requests', RACES, () => {
  it('lets one PO take a request line; the other is refused', async () => {
    const w = await freshOrg()
    const mr = await createMaterialRequest(db, w.org, w.project, {
      lines: [{ boqItemId: w.item.id }],
      neededBy: deliverBy(),
    })
    const raise = () =>
      w.client().projects.po.create({
        projectId: w.project.id,
        vendorId: w.vendor.id,
        deliverBy: deliverBy(),
        lines: [
          {
            requestLineId: mr.lines[0]?.id,
            boqItemId: w.item.id,
            phaseId: w.project.phaseOf('substructure').id,
            description: 'Cement 42.5R',
            unit: 'bag',
            quantity: '2000',
            rate: '9800',
          },
        ],
      })
    const results = await Promise.allSettled([raise(), raise()])
    expect(results.map(outcome).sort()).toEqual(['CONFLICT:request_line_taken', 'ok'])
  })

  it('numbers drafts made at once without a gap or a repeat', async () => {
    const w = await freshOrg()
    const draft = () =>
      w.client().projects.po.create({
        projectId: w.project.id,
        vendorId: w.vendor.id,
        deliverBy: deliverBy(),
        lines: [
          {
            phaseId: w.project.phaseOf('substructure').id,
            description: 'Sharp sand',
            unit: 'tonne',
            quantity: '10',
            rate: '18000',
          },
        ],
      })
    const made = await Promise.all([draft(), draft(), draft()])
    expect(made.map((p) => p.reference).sort()).toEqual(['PO-0001', 'PO-0002', 'PO-0003'])
  })

  it('renders and stores the PDF once when two people download it first at the same time', async () => {
    const w = await freshOrg()
    const po = await db.transaction((tx) =>
      createPurchaseOrder(tx, w.org, w.project, w.vendor, { status: 'approved' }),
    )
    const links = await Promise.all([
      w.client().projects.po.pdfLink({ id: po.id }),
      w.client().projects.po.pdfLink({ id: po.id }),
    ])
    expect(links.map((l) => l.fileName)).toEqual([`${po.reference}.pdf`, `${po.reference}.pdf`])
    const [row] = await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, po.id))
    const stored = await db
      .select({ id: files.id })
      .from(files)
      .where(eq(files.organizationId, w.org.id))
    expect(stored.map((f) => f.id)).toEqual([row?.pdfFileId])
  })
})
