import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { createEntity, createOrganization } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { stage } from './boq-import.test-world'
import { costsFixture, costsWorld } from './costs.test-world'

// The way out of `too_many_imports` (PR 4 review C4): your own waiting imports, wherever they
// are in your scope, newest first; never someone else's, another organization's, or a finished one.

describe('your waiting imports', () => {
  it('lists your own staged imports across projects, with each project', () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      const onVg = await stage(w.client, w.vg.id, undefined, { fileName: 'vg.xlsx' })
      const onPv = await stage(w.client, w.pv.id, undefined, {
        fileName: 'pv.xlsx',
        sha: 'b'.repeat(64),
      })
      const { items, total } = await w.client.projects.boqImport.waiting({})
      expect(total).toBe(2)
      expect(items.map((j) => [j.id, j.fileName, j.projectName])).toEqual(
        expect.arrayContaining([
          [onVg, 'vg.xlsx', 'Victoria Gardens Phase 2'],
          [onPv, 'pv.xlsx', w.pv.name],
        ]),
      )
      // A cancelled one leaves the list.
      await w.client.projects.boqImport.discard({ jobId: onPv })
      expect((await w.client.projects.boqImport.waiting({})).items.map((j) => j.id)).toEqual([onVg])
    }))

  it("never lists someone else's, or one outside your project limit", () =>
    withRollback(async (tx) => {
      const w = await costsWorld(tx)
      await stage(w.client, w.pv.id)
      const halima = w.as(w.halima.user)
      expect((await halima.projects.boqImport.waiting({})).total).toBe(0)
      await stage(halima, w.vg.id)
      expect((await halima.projects.boqImport.waiting({})).items.map((j) => j.projectId)).toEqual([
        w.vg.id,
      ])
    }))

  it("never shows another organization's waiting imports", () =>
    withRollback(async (tx) => {
      const theirs = await createOrganization(tx, { name: 'Other Developer Waiting' })
      const entity = await createEntity(tx, theirs, { name: 'Their SPV Ltd' })
      await costsFixture(tx, theirs, entity.id)
      const mine = await createOrganization(tx)
      const { client } = clientAs(tx, mine.owner)
      expect((await client.projects.boqImport.waiting({})).total).toBe(0)
    }))
})
