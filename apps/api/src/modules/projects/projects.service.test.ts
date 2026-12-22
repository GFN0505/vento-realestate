import { addDays, lagosTodayIso, plannedPercent, scheduleOf } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { projects } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createMilestone, createProject } from '@/test/factories'
import { behindSql, plannedPercentSql } from './project-progress-sql'
import { phasesOf } from './project-read'
import { projectsWorld } from './projects.test-world'

const today = lagosTodayIso()

/** A project whose plan runs `before` days back to `after` days ahead, at these percentages. */
const dated = (before: number, after: number) => ({
  plannedStartOn: addDays(today, -before),
  plannedHandoverOn: addDays(today, after),
})

describe('projects list', () => {
  it('lists, counts and filters by chip, with Behind worked out as the shared rule says', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const behind = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        name: 'Victoria Gardens Phase 2',
        status: 'in_construction',
        ...dated(300, 240),
        phases: [{ phase: 'site_prep', percentComplete: 100 }, 'substructure', 'superstructure'],
      })
      await createMilestone(tx, w.org, behind, {
        phase: 'superstructure',
        plannedOn: addDays(today, -12),
      })
      await createProject(tx, w.org, {
        entityId: w.parkview.id,
        name: 'Parkview Residences',
        status: 'in_construction',
        ...dated(10, 500),
      })
      await createProject(tx, w.org, {
        entityId: w.lekki.id,
        name: 'Abuja Heights',
        ...dated(-30, 700),
      })
      await createProject(tx, w.org, { entityId: w.lekki.id, name: 'Old estate', archived: true })
      const all = await w.client.projects.list({})
      expect(all.items.map((p) => p.name).sort()).toEqual([
        'Abuja Heights',
        'Parkview Residences',
        'Victoria Gardens Phase 2',
      ])
      expect(all.counts).toEqual({ active: 3, inConstruction: 2, planning: 1, behind: 1 })
      const row = all.items.find((p) => p.name === 'Victoria Gardens Phase 2')
      expect(row?.schedule).toEqual({ behind: true, daysBehind: 12 })
      expect(row?.currentPhase).toBe('substructure')
      expect(row?.nextMilestone).toMatchObject({ status: 'late' })
      const names = async (filter: 'behind' | 'planning' | 'archived' | 'in_construction') =>
        (await w.client.projects.list({ filter })).items.map((p) => p.name)
      expect(await names('behind')).toEqual(['Victoria Gardens Phase 2'])
      expect(await names('planning')).toEqual(['Abuja Heights'])
      expect(await names('archived')).toEqual(['Old estate'])
      expect((await names('in_construction')).sort()).toEqual([
        'Parkview Residences',
        'Victoria Gardens Phase 2',
      ])
    }))

  it('searches, sorts and intersects the company filter with the viewer’s companies', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      await createProject(tx, w.org, { entityId: w.victoria.id, name: 'Victoria Gardens Phase 2' })
      await createProject(tx, w.org, { entityId: w.parkview.id, name: 'Parkview Residences' })
      const search = await w.client.projects.list({ q: 'garden' })
      expect(search.items.map((p) => p.name)).toEqual(['Victoria Gardens Phase 2'])
      const byName = await w.client.projects.list({ sort: 'name', dir: 'asc' })
      expect(byName.items.map((p) => p.name)).toEqual([
        'Parkview Residences',
        'Victoria Gardens Phase 2',
      ])
      const funmi = w.as(w.funmi.user)
      expect((await funmi.projects.list({})).items.map((p) => p.name)).toEqual([
        'Parkview Residences',
      ])
      expect(await funmi.projects.list({ entityId: w.victoria.id })).toMatchObject({
        items: [],
        total: 0,
        counts: { active: 0 },
      })
      expect((await funmi.projects.options({})).items.map((p) => p.name)).toEqual([
        'Parkview Residences',
      ])
    }))

  it('keeps a page of 50 under 50 KB', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      for (let i = 0; i < 50; i++) {
        await createProject(tx, w.org, { entityId: w.victoria.id, name: `Estate ${i + 1}` })
      }
      const page = await w.client.projects.list({ pageSize: 50 })
      expect(page.items).toHaveLength(50)
      expect(JSON.stringify(page).length).toBeLessThan(50_000)
    }))
})

describe('progress SQL parity', () => {
  it('works out planned % and Behind in SQL exactly as the shared rules do', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const cases = [
        { ...dated(300, 240), percents: [100, 100, 75, 20, 10] },
        { ...dated(486, 113), percents: [100, 100, 100, 100, 100, 40] },
        { ...dated(63, 437), percents: [100, 50] },
        { ...dated(-30, 700), percents: [] },
        { ...dated(100, 100), percents: [100, 100, 40] },
        { ...dated(1, 0), percents: [] },
      ]
      for (const [i, c] of cases.entries()) {
        const phases = [
          'site_prep',
          'substructure',
          'superstructure',
          'roofing',
          'mep',
          'finishing',
        ] as const
        const p = await createProject(tx, w.org, {
          entityId: w.victoria.id,
          name: `Case ${i}`,
          plannedStartOn: c.plannedStartOn,
          plannedHandoverOn: c.plannedHandoverOn,
          phases: phases.map((phase, j) => ({ phase, percentComplete: c.percents[j] ?? 0 })),
        })
        const [sqlRow] = await tx
          .select({
            planned: plannedPercentSql(today),
            behind: behindSql(today),
            progress: projects.progressPercent,
          })
          .from(projects)
          .where(and(eq(projects.organizationId, w.org.id), eq(projects.id, p.id)))
        const fromTs = (await phasesOf(tx, w.org.id, [p.id])).get(p.id) ?? []
        const planned = plannedPercent(fromTs, today)
        expect({ i, planned: sqlRow?.planned }).toEqual({ i, planned })
        const shared = scheduleOf(
          { projectPercent: sqlRow?.progress ?? '0', plannedPercent: planned },
          [],
          today,
        )
        expect({ i, behind: sqlRow?.behind }).toEqual({ i, behind: shared.behind })
      }
    }))
})

describe('project detail and hints', () => {
  it('answers NOT_FOUND for a project in a company the viewer can’t see', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const p = await createProject(tx, w.org, { entityId: w.victoria.id })
      await expect(w.as(w.funmi.user).projects.get({ id: p.id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      expect(await w.as(w.funmi.user).projects.nameTaken({ name: p.name })).toBeNull()
      expect(await w.client.projects.nameTaken({ name: 'victoria gardens phase 2' })).toEqual({
        id: p.id,
        name: p.name,
      })
    }))

  it('offers managers who can edit projects in the company, by name', () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const parkview = await w.client.projects.managerOptions({ entityId: w.parkview.id })
      expect(parkview.items.map((m) => m.name)).toEqual([
        'Funmi Akande',
        'Kunle Ojo',
        'Olumide Bankole',
      ])
      const victoria = await w.client.projects.managerOptions({ entityId: w.victoria.id })
      expect(victoria.items.map((m) => m.name)).toEqual(['Kunle Ojo', 'Olumide Bankole'])
      await expect(
        w.as(w.funmi.user).projects.managerOptions({ entityId: w.victoria.id }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})
