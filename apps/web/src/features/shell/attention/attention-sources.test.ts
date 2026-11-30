import type { LandBlocker, ProjectQueueItem } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { attentionRows } from './attention-sources'

const TODAY = '2026-11-30'
const blocker: LandBlocker = {
  parcelId: '0193a000-0000-7000-8000-000000000001',
  parcelName: 'P-0018 Idu family land',
  type: 'caveat',
  reference: null,
  others: 0,
  since: '2026-10-02',
}
const late: ProjectQueueItem = {
  kind: 'milestone_late_major',
  projectId: '0193a000-0000-7000-8000-000000000002',
  projectName: 'Victoria Gardens Phase 2',
  due: '2026-11-18',
  tone: 'rose',
  milestoneId: '0193a000-0000-7000-8000-000000000003',
  milestoneName: 'Roof slab · Block C',
  days: 12,
}

describe('Needs attention', () => {
  it('merges land blockers and late milestones, oldest first', () => {
    const rows = attentionRows({
      land: [blocker],
      projects: [late],
      projectChosen: false,
      canViewLand: true,
      today: TODAY,
    })
    expect(rows.map((r) => r.link.kind)).toEqual(['parcel', 'project'])
    expect(rows[1]).toMatchObject({
      title: 'Roof slab · Block C · Victoria Gardens Phase 2',
      meta: '12 days late',
      action: 'Open project',
    })
  })

  it("is land's queue alone when Projects isn't there", () => {
    const rows = attentionRows({
      land: [blocker],
      projects: null,
      projectChosen: false,
      canViewLand: true,
      today: TODAY,
    })
    expect(rows).toHaveLength(1)
    expect(rows[0]?.title).toBe('Caveat blocks sales on P-0018 Idu family land')
  })

  it("follows the project filter: land's parcel-wide blockers give way to the project's own", () => {
    const rows = attentionRows({
      land: [blocker],
      projects: [late],
      projectChosen: true,
      canViewLand: true,
      today: TODAY,
    })
    expect(rows.map((r) => r.link.kind)).toEqual(['project'])
  })
})
