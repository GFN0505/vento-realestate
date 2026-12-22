import { Decimal } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import {
  createMaterialRequest,
  createOrganization,
  createProject,
  createPurchaseOrder,
  createVendor,
} from '@/test/factories'
import { phaseCosts } from './phase-costs'
import { createPo } from './po.service'
import { cementPo, procurementWorld, TODAY } from './procurement.test-world'
import { createRequest } from './requests.service'

// Records that cross a boundary inside one organization (another project or company) or reach
// across organizations through the costs seam. purchasing.scope.test.ts walks the id-taking
// procedures; these are the writes and filters it doesn't reach (plan §2 Invariants, §6 Scope).

describe('a PO or request that names another project’s records', () => {
  it('refuses a PO on Parkview that takes a Victoria Gardens request line', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const request = await createMaterialRequest(tx, w.org, w.vg, {
        lines: [{ boqItemId: w.cementItem.id }],
      })
      const maker = await w.ctxOf(w.org.owner)
      const input = cementPo(w, { projectId: w.pv.id })
      const line = input.lines[0]
      if (!line) throw new Error('no line')
      await expect(
        createPo(
          maker,
          {
            ...input,
            lines: [
              {
                ...line,
                boqItemId: null,
                phaseId: w.pv.phaseOf('substructure').id,
                requestLineId: request.lines[0]?.id,
              },
            ],
          },
          TODAY,
        ),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        w.as(w.org.owner).projects.requests.get({ id: request.id }),
      ).resolves.toMatchObject({ status: 'open' })
    }))

  it('refuses a request on Parkview that names a Victoria Gardens BoQ item', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const maker = await w.ctxOf(w.org.owner)
      await expect(
        createRequest(
          maker,
          {
            projectId: w.pv.id,
            neededBy: '2026-12-20',
            lines: [{ boqItemId: w.cementItem.id, quantity: '10' }],
          },
          TODAY,
        ),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('refuses a PO line in a phase of another project', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const maker = await w.ctxOf(w.org.owner)
      const input = cementPo(w)
      const line = input.lines[0]
      if (!line) throw new Error('no line')
      await expect(
        createPo(
          maker,
          {
            ...input,
            lines: [{ ...line, boqItemId: null, phaseId: w.pv.phaseOf('substructure').id }],
          },
          TODAY,
        ),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})

describe('limited members writing requests and POs', () => {
  it('lets Halima raise requests only on her project, and Funmi only on Parkview', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const request = (client: ReturnType<typeof w.as>, projectId: string) =>
        client.projects.requests.create({
          projectId,
          neededBy: '2099-01-01',
          lines: [{ description: 'Sharp sand', unit: 'tonne', quantity: '5' }],
        })
      await expect(request(w.as(w.halima.user), w.vg.id)).resolves.toBeDefined()
      await expect(request(w.as(w.halima.user), w.pv.id)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(request(w.as(w.funmi.user), w.vg.id)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(request(w.as(w.funmi.user), w.pv.id)).resolves.toBeDefined()
    }))

  it('answers NOT_FOUND when Halima or Funmi create a PO on a project outside their scope', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const line = {
        phaseId: w.pv.phaseOf('substructure').id,
        description: 'Sharp sand',
        unit: 'tonne',
        quantity: '5',
        rate: '18000',
      }
      await expect(
        w.as(w.halima.user).projects.po.create({
          projectId: w.pv.id,
          vendorId: w.bua.id,
          deliverBy: '2099-01-01',
          lines: [line],
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        w.as(w.funmi.user).projects.po.create({
          projectId: w.vg.id,
          vendorId: w.bua.id,
          deliverBy: '2099-01-01',
          lines: [{ ...line, phaseId: w.vg.phaseOf('substructure').id }],
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('answers an empty page, never another project’s rows, to an explicit out-of-scope filter', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      await createPurchaseOrder(tx, w.org, w.pv, w.bua)
      await createMaterialRequest(tx, w.org, w.pv)
      for (const call of [
        () => w.as(w.halima.user).projects.po.list({ projectId: w.pv.id }),
        () => w.as(w.halima.user).projects.requests.list({ projectId: w.pv.id }),
        () => w.as(w.halima.user).projects.po.list({ vendorId: w.bua.id, projectId: w.pv.id }),
      ]) {
        const result = await call().then(
          (page) => page.total,
          (e: { code?: string }) => e.code,
        )
        expect([0, 'NOT_FOUND']).toContain(result)
      }
    }))
})

describe('the costs seam across organizations', () => {
  it('reads nothing for another organization’s project, whatever the ids asked for', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const theirs = await createOrganization(tx)
      const project = await createProject(tx, theirs, { status: 'in_construction' })
      await createPurchaseOrder(tx, theirs, project, await createVendor(tx, theirs), {
        status: 'approved',
      })
      const costs = await phaseCosts(tx, await w.ctxOf(w.org.owner), [project.id, w.vg.id])
      expect([...costs.keys()]).toEqual([])
    }))

  it('matches a hand calculation: only approved lines, each phase to the kobo, before VAT', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const rows = [
        { phase: 'substructure', quantity: '12.345', rate: '18333.33' },
        { phase: 'substructure', quantity: '0.005', rate: '1.00' },
        { phase: 'roofing', quantity: '3', rate: '1234.565' },
      ] as const
      // rate has 2 decimals in the schema; keep the third row valid.
      const seeds = rows.map((r) => ({ ...r, rate: new Decimal(r.rate).toFixed(2) }))
      await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved', lines: seeds })
      await createPurchaseOrder(tx, w.org, w.vg, w.bua, { lines: [{ quantity: '99999' }] })
      const costs = await phaseCosts(tx, await w.ctxOf(w.kunle.user), [w.vg.id])
      // 12.345 × 18,333.33 = 226,324.957… → 226,324.96; 0.005 × 1.00 = 0.005 → 0.01; sum 226,324.97.
      expect(costs.get(w.vg.phaseOf('substructure').id)?.committed).toBe('226324.97')
      // 3 × 1,234.57 = 3,703.71 (the rate rounds half up to 1,234.57 first).
      expect(costs.get(w.vg.phaseOf('roofing').id)?.committed).toBe('3703.71')
    }))
})
