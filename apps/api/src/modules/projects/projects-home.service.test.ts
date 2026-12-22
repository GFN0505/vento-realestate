import { addDays, lagosTodayIso } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import {
  createCustomRole,
  createEncumbrance,
  createMember,
  createMilestone,
  createParcel,
  createProject,
} from '@/test/factories'
import { projectsWorld } from './projects.test-world'

const today = lagosTodayIso()
const dated = (before: number, after: number) => ({
  plannedStartOn: addDays(today, -before),
  plannedHandoverOn: addDays(today, after),
})

/** Victoria Gardens Phase 2 behind (a slab 12 days late), Parkview on track, Abuja Heights blocked. */
async function homeWorld(tx: Parameters<typeof projectsWorld>[0]) {
  const w = await projectsWorld(tx)
  const victoria = await createProject(tx, w.org, {
    entityId: w.victoria.id,
    name: 'Victoria Gardens Phase 2',
    status: 'in_construction',
    ...dated(300, 240),
    phases: [
      { phase: 'site_prep', percentComplete: 100 },
      { phase: 'substructure', percentComplete: 100 },
      { phase: 'superstructure', percentComplete: 75 },
      { phase: 'roofing', percentComplete: 20 },
      { phase: 'mep', percentComplete: 10 },
      'finishing',
      'external_works',
      'handover',
    ],
  })
  await createMilestone(tx, w.org, victoria, { plannedOn: addDays(today, -12) })
  await createMilestone(tx, w.org, victoria, {
    name: 'Block A walls',
    phase: 'superstructure',
    plannedOn: addDays(today, -3),
  })
  await createMilestone(tx, w.org, victoria, {
    name: 'Practical completion',
    phase: 'handover',
    plannedOn: addDays(today, 5),
  })
  const parkview = await createProject(tx, w.org, {
    entityId: w.parkview.id,
    name: 'Parkview Residences',
    status: 'in_construction',
    ...dated(10, 500),
  })
  const idu = await createParcel(tx, w.org, { entityId: w.victoria.id, name: 'Idu family land' })
  await createEncumbrance(tx, w.org, idu, { servedOn: '2026-10-01' })
  const abuja = await createProject(tx, w.org, {
    entityId: w.victoria.id,
    name: 'Abuja Heights',
    ...dated(-30, 700),
    parcelIds: [idu.id],
  })
  await createProject(tx, w.org, {
    entityId: w.parkview.id,
    name: 'Parkview Phase 1',
    status: 'completed',
    phases: [{ phase: 'site_prep', percentComplete: 100 }],
  })
  return { ...w, victoria, parkview, abuja, idu }
}

describe('projects home: project manager', () => {
  it('shows the furthest behind, the queue by due date then impact, and the next 30 days', () =>
    withRollback(async (tx) => {
      const w = await homeWorld(tx)
      const home = await w.client.projects.home({ view: 'pm' })
      expect(home.pm?.progress).toMatchObject({
        count: 3,
        behind: 1,
        focus: { name: 'Victoria Gardens Phase 2', progressPercent: '46.00', daysBehind: 12 },
      })
      expect(home.pm?.queue.items.map((q) => [q.kind, q.tone])).toEqual([
        ['parcel_blocked', 'rose'],
        ['milestone_late', 'rose'],
        ['milestone_late', 'amber'],
        ['milestone_due', 'slate'],
      ])
      expect(home.pm?.queue.total).toBe(4)
      expect(home.pm?.upcoming.map((m) => m.name)).toEqual([
        'Roof slab · Block C',
        'Block A walls',
        'Practical completion',
      ])
    }))

  it('follows the project filter and gives an out-of-scope project empty parts', () =>
    withRollback(async (tx) => {
      const w = await homeWorld(tx)
      const one = await w.client.projects.home({ view: 'pm', projectId: w.parkview.id })
      expect(one.pm?.progress).toMatchObject({
        count: 1,
        behind: 0,
        focus: { name: 'Parkview Residences' },
      })
      expect(one.pm?.queue.items).toEqual([])
      const funmi = w.as(w.funmi.user)
      const theirs = await funmi.projects.home({ view: 'pm', projectId: w.victoria.id })
      expect(theirs).toMatchObject({
        hasProjects: false,
        pm: { progress: { count: 0 }, upcoming: [] },
      })
      const all = await funmi.projects.home({ view: 'pm' })
      expect(all.pm?.progress.focus?.name).toBe('Parkview Residences')
      expect(JSON.stringify(all)).not.toContain('Victoria')
    }))

  it('names a blocking parcel and its date only for those who can see it, keeping the type', () =>
    withRollback(async (tx) => {
      const w = await homeWorld(tx)
      const role = await createCustomRole(tx, w.org, {
        name: 'Builder',
        permissions: { projects: ['view', 'edit'] },
      })
      const builder = await createMember(tx, w.org, { role: 'viewer', roleId: role.id })
      const blocked = (await w.as(builder.user).projects.home({ view: 'pm' })).pm?.queue.items[0]
      expect(blocked).toMatchObject({
        kind: 'parcel_blocked',
        parcelId: null,
        parcelName: null,
        due: null,
        encumbranceType: 'caveat',
      })
      const seen = (await w.client.projects.home({ view: 'pm' })).pm?.queue.items[0]
      expect(seen).toMatchObject({
        parcelId: w.idu.id,
        parcelName: 'Idu family land',
        due: '2026-10-01',
      })
    }))
})

describe('projects home: executive', () => {
  it('averages open and completed projects and raises only milestones over 7 days late', () =>
    withRollback(async (tx) => {
      const w = await homeWorld(tx)
      const home = await w.as(w.org.owner).projects.home({ view: 'executive' })
      // (46 + 0 + 0 + 100) ÷ 4: Parkview Phase 1 has one phase, at 100%. No BoQ anywhere, so the
      // plain mean.
      expect(home.executive?.completion).toEqual({
        percent: '36.50',
        active: 4,
        behind: 1,
        weightedBy: 'default',
      })
      expect(home.executive?.attention.items).toMatchObject([
        { kind: 'milestone_late_major', milestoneName: 'Roof slab · Block C', days: 12 },
      ])
      const abuja = await w
        .as(w.org.owner)
        .projects.home({ view: 'executive', projectId: w.abuja.id })
      expect(abuja.executive?.attention.items.map((i) => i.kind)).toEqual(['parcel_blocked'])
    }))

  it('limits Funmi to Parkview in every part', () =>
    withRollback(async (tx) => {
      const w = await homeWorld(tx)
      const home = await w.as(w.funmi.user).projects.home({ view: 'executive' })
      expect(home.executive).toEqual({
        completion: { percent: '50.00', active: 2, behind: 0, weightedBy: 'default' },
        attention: { items: [], total: 0 },
        budget: { items: [], total: 0, costsFrom: 'purchasing' },
      })
    }))
})
