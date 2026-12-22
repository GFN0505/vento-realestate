import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { projectParcels, projectPhases, projects } from '@/db/schema'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { withRollback } from '@/test/db'
import {
  createCustomRole,
  createEncumbrance,
  createMember,
  createParcel,
  createProject,
  createReadyFile,
} from '@/test/factories'
import { projectsWorld } from './projects.test-world'

/** Every projects row of the organization, to prove Land's changes write none. */
async function projectRows(tx: DbOrTx, organizationId: string) {
  return {
    projects: await tx.select().from(projects).where(eq(projects.organizationId, organizationId)),
    phases: await tx
      .select()
      .from(projectPhases)
      .where(eq(projectPhases.organizationId, organizationId)),
    links: await tx
      .select()
      .from(projectParcels)
      .where(eq(projectParcels.organizationId, organizationId)),
  }
}

describe('project parcels', () => {
  it('links idempotently, with the other-company and not-acquired notes', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const p = await createProject(tx, w.org, { entityId: w.lekki.id, name: 'Lekki Pearl' })
      const plot = await createParcel(tx, w.org, { entityId: w.victoria.id })
      const linked = await w.client.projects.parcels.link({ projectId: p.id, parcelId: plot.id })
      expect(linked.parcels).toEqual({
        items: [
          expect.objectContaining({
            name: 'Plot 22, Folu Ayo',
            otherCompany: true,
            notAcquired: true,
          }),
        ],
        hiddenCount: 0,
      })
      await w.client.projects.parcels.link({ projectId: p.id, parcelId: plot.id })
      const links = await tx.select().from(projectParcels).where(eq(projectParcels.projectId, p.id))
      expect(links).toHaveLength(1)
      const candidates = await w.client.projects.parcels.candidates({ projectId: p.id })
      expect(candidates.items[0]).toMatchObject({
        otherCompany: true,
        notAcquired: true,
        linkedTo: [{ id: p.id, name: 'Lekki Pearl' }],
      })
    }))

  it('neither offers nor links an archived parcel, nor one outside the viewer’s companies', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const p = await createProject(tx, w.org, { entityId: w.parkview.id })
      const archived = await createParcel(tx, w.org, { entityId: w.parkview.id, archived: true })
      const lekkis = await createParcel(tx, w.org, { entityId: w.lekki.id, name: 'Lekki plot' })
      const funmi = w.as(w.funmi.user)
      expect((await funmi.projects.parcels.candidates({})).items).toEqual([])
      for (const parcelId of [archived.id, lekkis.id]) {
        await expect(
          funmi.projects.parcels.link({ projectId: p.id, parcelId }),
        ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
    }))

  it('needs Land & title view, saying who can', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const role = await createCustomRole(tx, w.org, {
        name: 'Builder',
        permissions: { projects: ['view', 'edit'] },
      })
      const builder = await createMember(tx, w.org, { role: 'viewer', roleId: role.id })
      const p = await createProject(tx, w.org, { entityId: w.victoria.id })
      const plot = await createParcel(tx, w.org, { entityId: w.victoria.id })
      await expect(
        w.as(builder.user).projects.parcels.link({ projectId: p.id, parcelId: plot.id }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', data: { reason: 'permission' } })
      await expect(w.as(builder.user).projects.parcels.candidates({})).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
    }))

  it('shows Land’s block as a banner and drops it when the engine clears it, writing nothing here', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      await seedDefaultRules(tx, w.org.id, w.org.ownerMemberId)
      const ngozi = await createMember(tx, w.org, { role: 'land_legal', name: 'Ngozi Adeyemi' })
      const aisha = await createMember(tx, w.org, { role: 'finance', name: 'Aisha Bello' })
      const plot = await createParcel(tx, w.org, { entityId: w.victoria.id, status: 'acquired' })
      const p = await createProject(tx, w.org, { entityId: w.victoria.id, parcelIds: [plot.id] })
      expect((await w.client.projects.get({ id: p.id })).banners).toEqual([])
      const enc = await createEncumbrance(tx, w.org, plot, { recordedBy: ngozi.user })
      expect((await w.client.projects.get({ id: p.id })).banners).toEqual([
        {
          kind: 'blocked',
          parcelId: plot.id,
          parcelName: 'Plot 22, Folu Ayo',
          encumbranceType: 'caveat',
          reference: 'CV/LAG/2026/114',
        },
      ])
      const before = await projectRows(tx, w.org.id)
      const file = await createReadyFile(tx, w.org, { uploadedBy: ngozi.user, storage: w.storage })
      const sent = await w.as(ngozi.user).land.encumbrances.requestClear({
        id: enc.id,
        expectedVersion: 1,
        clearedOn: '2026-11-20',
        evidence: { fileId: file.id },
        reason: 'Family withdrew the caveat',
      })
      const requestId = sent.pendingRequestId ?? ''
      await w.as(aisha.user).approvals.decide({ requestId, decision: 'approve' })
      await w.as(w.org.owner).approvals.decide({ requestId, decision: 'approve' })
      expect((await w.client.projects.get({ id: p.id })).banners).toEqual([])
      expect(await projectRows(tx, w.org.id)).toEqual(before)
    }))

  it('shows a mortgage amber without its holder, and a hidden parcel without its name', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const mortgaged = await createParcel(tx, w.org, {
        entityId: w.parkview.id,
        name: 'Parkview Block B',
      })
      await createEncumbrance(tx, w.org, mortgaged, {
        type: 'mortgage',
        blocksSales: false,
        claimant: 'Sterling Bank',
      })
      const theirs = await createParcel(tx, w.org, {
        entityId: w.victoria.id,
        name: 'Idu family land',
      })
      await createEncumbrance(tx, w.org, theirs, { reference: 'CV/FCT/2026/031' })
      const p = await createProject(tx, w.org, {
        entityId: w.parkview.id,
        parcelIds: [mortgaged.id, theirs.id],
      })
      const detail = await w.as(w.funmi.user).projects.get({ id: p.id })
      expect(detail.parcels).toMatchObject({
        items: [{ name: 'Parkview Block B' }],
        hiddenCount: 1,
      })
      expect(detail.banners).toEqual([
        {
          kind: 'blocked',
          parcelId: null,
          parcelName: null,
          encumbranceType: 'caveat',
          reference: null,
        },
        {
          kind: 'encumbered',
          parcelId: mortgaged.id,
          parcelName: 'Parkview Block B',
          encumbranceType: 'mortgage',
        },
      ])
      expect(JSON.stringify(detail)).not.toContain('Sterling Bank')
      expect(JSON.stringify(detail)).not.toContain('Idu family land')
    }))

  it('unlinks, and Undo links again', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const plot = await createParcel(tx, w.org, { entityId: w.victoria.id })
      const p = await createProject(tx, w.org, { entityId: w.victoria.id, parcelIds: [plot.id] })
      const gone = await w.client.projects.parcels.unlink({ projectId: p.id, parcelId: plot.id })
      expect(gone.parcels?.items).toEqual([])
      await expect(
        w.client.projects.parcels.unlink({ projectId: p.id, parcelId: plot.id }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const back = await w.client.projects.parcels.link({ projectId: p.id, parcelId: plot.id })
      expect(back.parcels?.items).toHaveLength(1)
    }))
})
