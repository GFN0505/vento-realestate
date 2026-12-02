import { lagosTodayIso } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import {
  createBoqItem,
  createEntity,
  createOrganization,
  createProject,
  setOverride,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { costsCalls, costsFixture, costsWorld, itemInput } from './costs.test-world'

// Who sees what (plan §6): the BoQ and budget through projectScope (company and project limits,
// decision 0030), materials and rates organization-wide, and figures from projects only from
// projects in the viewer's scope.

describe('costs scope', () => {
  it('lets Halima work only on her project’s BoQ, NOT_FOUND elsewhere, writing nothing there', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const halima = w.as(w.halima.user)
      const mine = await halima.projects.boq.addItem(itemInput(w.vg))
      expect(mine.summary.itemCount).toBe(1)
      const theirs = await createBoqItem(tx, w.org, w.pv)
      for (const [name, call] of costsCalls({
        project: w.pv.id,
        phase: w.pv.phaseOf('superstructure').id,
        material: w.cement.id,
        rate: '0192f6a0-0000-7000-8000-000000000001',
        item: theirs.id,
      }).filter(([n]) => n.startsWith('boq.') || n === 'budget.get')) {
        await expect(call(halima), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      // Keep as original budget is refused before scope: it's an Owner or Admin act (0035).
      await expect(
        halima.projects.budget.baseline({ projectId: w.pv.id, expectedTotal: '1.00' }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', data: { reason: 'permission' } })
      // Superseding it is the owners' alone (decision 0038), refused before scope too.
      await expect(
        halima.projects.budget.supersede({
          projectId: w.pv.id,
          expectedTotal: '1.00',
          expectedPhases: [],
          reason: 'The bank signed the revised BoQ',
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', data: { reason: 'owner_only' } })
      // Nor can she ask whether a change to their BoQ needs approval.
      await expect(
        halima.approvals.preview({
          actionKey: 'projects.boq.change',
          subject: { type: 'boq_item', id: theirs.id },
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const pv = await w.client.projects.boq.list({ projectId: w.pv.id })
      expect(pv.summary.itemCount).toBe(1)
    }))

  it('shows Halima the cement price, and its BoQ figures only from her project', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await createBoqItem(tx, w.org, w.vg, { materialId: w.cement.id, quantity: '100' })
      await createBoqItem(tx, w.org, w.pv, {
        materialId: w.cement.id,
        quantity: '300',
        rate: '8000',
      })
      const hers = await w.as(w.halima.user).projects.materials.get({ id: w.cement.id })
      expect(hers).toMatchObject({ latest: { rate: '9800.00' }, boqRate: '8600.00' })
      expect(hers.effect).toEqual([
        {
          projectId: w.vg.id,
          projectName: 'Victoria Gardens Phase 2',
          quantity: '100.000',
          boqAmount: '860000.00',
          atTodayRates: '980000.00',
          difference: '120000.00',
        },
      ])
      const all = await w.client.projects.materials.get({ id: w.cement.id })
      expect(all.boqRate).toBe('8150.00')
      expect(all.effect.map((e) => e.projectName)).toEqual([
        'Parkview Residences',
        'Victoria Gardens Phase 2',
      ])
      const funmi = await w.as(w.funmi.user).projects.materials.list({})
      expect(funmi.items[0]?.boqRate).toBe('8000.00')
    }))

  it('lets Halima add materials and quotes, but not change or withdraw what others rely on', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const halima = w.as(w.halima.user)
      const made = await halima.projects.materials.create({
        name: 'Y12 rebar',
        unit: 'tonne',
        group: 'steel',
      })
      expect(made.can).toEqual({ edit: false, archive: false })
      const quote = await halima.projects.rates.add({
        materialId: w.cement.id,
        rate: '9900',
        rateOn: lagosTodayIso(),
        supplierName: 'Okafor Cement Depot',
      })
      const refusal = {
        code: 'FORBIDDEN',
        data: { reason: 'all_entities_required' },
        message:
          'Only people with access to every company and project can change shared materials and rates. Ask Olumide Bankole (owner).',
      }
      for (const call of [
        () => halima.projects.materials.update({ id: made.id, expectedVersion: 1, name: 'Y12' }),
        () => halima.projects.materials.archive({ id: made.id }),
        () => halima.projects.materials.restore({ id: made.id }),
        () => halima.projects.rates.withdraw({ id: quote.id, reason: 'Typed wrong' }),
        () => halima.projects.rates.restore({ id: quote.id }),
      ]) {
        await expect(call()).rejects.toMatchObject(refusal)
      }
      // Funmi (limited to one company) is refused the same way; Kunle, with no limits, isn't.
      await expect(
        w.as(w.funmi.user).projects.rates.withdraw({ id: quote.id, reason: 'Typed wrong' }),
      ).rejects.toMatchObject({ data: { reason: 'all_entities_required' } })
      const withdrawn = await w.client.projects.rates.withdraw({
        id: quote.id,
        reason: 'Typed wrong',
      })
      expect(withdrawn.withdrawn?.reason).toBe('Typed wrong')
    }))

  it('leaves a handed-over project’s items out of the library’s figures', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const done = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        name: 'Victoria Gardens Phase 1',
        status: 'handed_over',
      })
      await createBoqItem(tx, w.org, done, { materialId: w.cement.id })
      const m = await w.client.projects.materials.get({ id: w.cement.id })
      expect(m).toMatchObject({ boqRate: null, vsBoqPercent: null, effect: [] })
    }))

  it('answers NOT_FOUND to every costs procedure and leaves the budget parts null without the feature', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await setOverride(tx, org, { kind: 'release', key: 'projects.costs', enabled: false })
      const entity = await createEntity(tx, org)
      const ids = await costsFixture(tx, org, entity.id)
      const { client } = clientAs(tx, org.owner)
      for (const [name, call] of [
        ...costsCalls(ids),
        ['materials.list', (c) => c.projects.materials.list({})],
        ['materials.options', (c) => c.projects.materials.options({})],
        [
          'materials.create',
          (c) => c.projects.materials.create({ name: 'Diesel', unit: 'litre', group: 'fuel' }),
        ],
      ] as ReturnType<typeof costsCalls>) {
        await expect(call(client), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      const detail = await client.projects.get({ id: ids.project })
      expect(detail).toMatchObject({ budget: null, costs: null })
      expect(detail.phases.every((p) => p.budget === null)).toBe(true)
      expect((await client.projects.list({})).items[0]?.budget).toBeNull()
      const home = await client.projects.home({ view: 'executive' })
      expect(home.executive?.budget).toBeNull()
      // The data's effect stays (risk 7): the stored % is still weighted by the BoQ.
      expect(home.executive?.completion.weightedBy).toBe('budget')
    }))
})
