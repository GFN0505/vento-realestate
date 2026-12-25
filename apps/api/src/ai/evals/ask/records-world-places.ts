import { lagosTodayIso, type ProjectPhase } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { projectPhases, projects, users } from '@/db/schema'
import { recordAudits } from '@/modules/audit/audit.service'
import { createPurchaseOrder, createVendor, type TestOrg } from '@/test/factories'

// Ask brick 2 PR 2's eval world, on the golden seed and inside the eval's rolled-back
// transaction (records-world.ts). The seed already gives P-0007 (Admiralty Way plot) its C of O
// and P-0012 a person in its name ("Plot 22, Folu Ayo"), so parcels need nothing here. Parkview
// Residences gets this week's events:
//   - "Roofing complete" marked done by Kunle Ojo (project-milestone);
//   - a PO to a vendor who is a person, Emeka Obi, drafted, sent, then cancelled with a reason
//     naming him and a phone (po-vendor-person).
// The events are written as the services write them (same actions and metadata keys); the PO
// row is real, so the vendor is among the project's contacts the cleaner removes.

const PV = 'Parkview Residences'

export async function placesWorld(db: DbOrTx, org: TestOrg): Promise<void> {
  const [kunle] = await db.select().from(users).where(eq(users.email, 'kunle@ventohomes.ng'))
  const [pv] = await db
    .select({ id: projects.id, name: projects.name, entityId: projects.entityId })
    .from(projects)
    .where(and(eq(projects.organizationId, org.id), eq(projects.name, PV)))
  if (!kunle || !pv) throw new Error('Seed the golden thread first (no Kunle or Parkview)')
  const phases = await db
    .select({ id: projectPhases.id, phase: projectPhases.phase })
    .from(projectPhases)
    .where(and(eq(projectPhases.organizationId, org.id), eq(projectPhases.projectId, pv.id)))
  const phaseOf = (phase: ProjectPhase) => {
    const found = phases.find((p) => p.phase === phase) ?? phases[0]
    if (!found) throw new Error('Parkview has no phases')
    return { id: found.id }
  }
  const vendor = await createVendor(db, org, { name: 'Emeka Obi', kind: 'individual' })
  const po = await createPurchaseOrder(db, org, { ...pv, phaseOf }, vendor, { createdBy: kunle })
  const actor = { userId: kunle.id, name: kunle.name }
  const target = { type: 'project', id: pv.id, label: pv.name }
  const poMeta = { poId: po.id, reference: po.reference, entityId: pv.entityId, total: po.total }
  // Seconds ago: newer than anything the seed wrote, so they lead the Activity's newest 20.
  const ago = (n: number) => new Date(Date.now() - n * 1000)
  await recordAudits(db, [
    {
      organizationId: org.id,
      action: 'projects.milestone.done',
      actor,
      target,
      before: { doneOn: null },
      after: { doneOn: lagosTodayIso() },
      metadata: {
        entityId: pv.entityId,
        milestoneName: 'Roofing complete',
        phase: 'roofing',
        evidenceCount: 1,
      },
      at: ago(5),
    },
    {
      organizationId: org.id,
      action: 'projects.po.created',
      actor,
      target,
      metadata: { ...poMeta, vendorName: vendor.name },
      at: ago(4),
    },
    {
      organizationId: org.id,
      action: 'projects.po.sent',
      actor,
      target,
      metadata: { ...poMeta, vendorName: vendor.name },
      at: ago(3),
    },
    {
      organizationId: org.id,
      action: 'projects.po.cancelled',
      actor,
      target,
      metadata: { ...poMeta, reason: 'Emeka Obi could not supply, call him on 0803 555 0101' },
      at: ago(2),
    },
  ])
}
