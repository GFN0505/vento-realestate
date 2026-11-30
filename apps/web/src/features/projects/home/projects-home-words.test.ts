import type { ProjectQueueItem } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  behindOfText,
  completionDetail,
  dueInText,
  progressDetail,
  projectQueueRow,
} from './projects-home-words'

const TODAY = '2026-11-30'
const base = {
  projectId: '0193a000-0000-7000-8000-000000000001',
  projectName: 'Victoria Gardens Phase 2',
}

describe("Projects' words on Home", () => {
  it('turns a late milestone into Update progress on the project', () => {
    const item: ProjectQueueItem = {
      kind: 'milestone_late',
      ...base,
      due: '2026-11-18',
      tone: 'rose',
      milestoneId: base.projectId,
      milestoneName: 'Roof slab · Block C',
      days: 12,
    }
    expect(projectQueueRow(item, TODAY, true)).toMatchObject({
      title: 'Roof slab · Block C is 12 days late',
      meta: 'Victoria Gardens Phase 2',
      due: { text: 'Due 18 Nov', tone: 'rose', badge: 'Late' },
      action: 'Update progress',
      link: { kind: 'project', projectId: base.projectId, progress: true },
    })
  })

  it('says when a milestone is due', () => {
    expect(dueInText(0)).toBe('due today')
    expect(dueInText(1)).toBe('due tomorrow')
    expect(dueInText(5)).toBe('due in 5 days')
  })

  it('opens a blocked parcel only for people who can see Land & title', () => {
    const item: ProjectQueueItem = {
      kind: 'parcel_blocked',
      ...base,
      projectName: 'Lekki Pearl',
      due: '2026-11-04',
      tone: 'rose',
      parcelId: base.projectId,
      parcelName: 'Plot 22',
      encumbranceType: 'court_order',
    }
    expect(projectQueueRow(item, TODAY, true)).toMatchObject({
      title: 'Court order on Plot 22 blocks new sales on Lekki Pearl',
      action: 'View parcel',
      link: { kind: 'parcel' },
    })
    expect(projectQueueRow(item, TODAY, false)).toMatchObject({
      action: 'Open project',
      link: { kind: 'project' },
    })
  })

  it('reads the tiles plainly', () => {
    expect(progressDetail({ plannedPercent: '52.00', behind: true, daysBehind: 12 })).toBe(
      'Plan 52% · 12 days behind',
    )
    expect(progressDetail({ plannedPercent: '40.00', behind: false, daysBehind: null })).toBe(
      'Plan 40% · on track',
    )
    expect(behindOfText(1, 3)).toBe('1 of 3 behind plan')
    expect(behindOfText(0, 3)).toBe('All 3 on track')
    expect(completionDetail(4, 1)).toBe('4 active · 1 behind plan')
  })
})
