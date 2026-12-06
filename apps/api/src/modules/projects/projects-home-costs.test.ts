import { projectCompletion } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { createBoqItem, createProject } from '@/test/factories'
import { costsWorld } from './costs.test-world'

// Slice 3's parts of the MD's Home (plan §8): Project completion weighted by budget, and the
// *Budget variance* panel, both following the company and project filters within scope.

describe('projects home: budgets', () => {
  it('weights completion by budget, a project without a BoQ weighing the average budget', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const done = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        name: 'Victoria Gardens Phase 1',
        status: 'completed',
        phases: [{ phase: 'superstructure', percentComplete: 100 }],
      })
      await createBoqItem(tx, w.org, done, { quantity: '1', rate: '300000000' })
      await createBoqItem(tx, w.org, w.pv, { quantity: '1', rate: '100000000' })
      const home = await w.as(w.org.owner).projects.home({ view: 'executive' })
      // Phase 1: 100% of 300m; Parkview: 0% of 100m; Victoria Gardens Phase 2: 0%, weighing 200m.
      expect(home.executive?.completion).toMatchObject({
        percent: projectCompletion([
          { percent: '100.00', budget: '300000000.00' },
          { percent: '0.00', budget: '100000000.00' },
          { percent: '0.00', budget: '0.00' },
        ]).percent,
        active: 3,
        weightedBy: 'budget',
      })
      expect(home.executive?.completion.percent).toBe('50.00')
    }))

  it('lists projects with a BoQ, largest budget first, with "Revised from" once kept', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await createBoqItem(tx, w.org, w.vg, { quantity: '1', rate: '3050000000' })
      await w
        .as(w.org.owner)
        .projects.budget.baseline({ projectId: w.vg.id, expectedTotal: '3050000000' })
      await createBoqItem(tx, w.org, w.vg, { phase: 'roofing', quantity: '1', rate: '50000000' })
      await createBoqItem(tx, w.org, w.pv, { quantity: '1', rate: '1600000000' })
      const home = await w.as(w.org.owner).projects.home({ view: 'executive' })
      expect(home.executive?.budget).toEqual({
        items: [
          {
            projectId: w.vg.id,
            name: 'Victoria Gardens Phase 2',
            budget: '3100000000.00',
            originalTotal: '3050000000.00',
            spent: '0.00',
            overBy: null,
          },
          {
            projectId: w.pv.id,
            name: 'Parkview Residences',
            budget: '1600000000.00',
            originalTotal: null,
            spent: '0.00',
            overBy: null,
          },
        ],
        total: 2,
        // Purchasing is available to this (internal) organization, so the seam reads POs.
        costsFrom: 'purchasing',
      })
    }))

  it('keeps at most 6 and counts the rest', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      for (let i = 1; i <= 7; i++) {
        const p = await createProject(tx, w.org, {
          entityId: w.victoria.id,
          name: `Estate ${i}`,
          status: 'in_construction',
        })
        await createBoqItem(tx, w.org, p, { quantity: '1', rate: String(i * 1000) })
      }
      const budget = (await w.as(w.org.owner).projects.home({ view: 'executive' })).executive
        ?.budget
      expect(budget?.items.map((i) => i.name)).toEqual([
        'Estate 7',
        'Estate 6',
        'Estate 5',
        'Estate 4',
        'Estate 3',
        'Estate 2',
      ])
      expect(budget?.total).toBe(7)
    }))

  it('follows the company and project filters, and each person’s scope', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await createBoqItem(tx, w.org, w.vg, { quantity: '1', rate: '300' })
      await createBoqItem(tx, w.org, w.pv, { quantity: '1', rate: '100' })
      const owner = w.as(w.org.owner)
      const names = async (
        p: Promise<{ executive: { budget: { items: { name: string }[] } | null } | null }>,
      ) => (await p).executive?.budget?.items.map((i) => i.name)
      expect(
        await names(owner.projects.home({ view: 'executive', entityId: w.parkview.id })),
      ).toEqual(['Parkview Residences'])
      expect(await names(owner.projects.home({ view: 'executive', projectId: w.vg.id }))).toEqual([
        'Victoria Gardens Phase 2',
      ])
      expect(await names(w.as(w.funmi.user).projects.home({ view: 'executive' }))).toEqual([
        'Parkview Residences',
      ])
      const halima = await w.as(w.halima.user).projects.home({ view: 'executive' })
      expect(halima.executive?.budget?.items.map((i) => i.name)).toEqual([
        'Victoria Gardens Phase 2',
      ])
      expect(halima.executive?.completion.active).toBe(1)
    }))
})
