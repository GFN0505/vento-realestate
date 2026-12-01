import type { ProjectQueueItem, SiteQueueItem } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  behindOfText,
  completionDetail,
  dueInText,
  issuesDetail,
  onSiteDetail,
  pmQueue,
  progressDetail,
  projectQueueRow,
  siteQueueRow,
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

describe("the site diary's parts of the PM's Home", () => {
  const missing: SiteQueueItem = {
    kind: 'diary_missing',
    ...base,
    projectName: 'Victoria Gardens Ph 2',
    due: '2026-11-29',
    tone: 'amber',
  }
  const issue: SiteQueueItem = {
    kind: 'issue_open',
    ...base,
    due: '2026-11-27',
    tone: 'rose',
    issueId: '0193a000-0000-7000-8000-000000000009',
    issueType: 'safety',
    description: 'Scaffold',
    areaName: 'Block B',
    days: 3,
  }

  it('asks for yesterday’s missing diary on the project', () => {
    expect(siteQueueRow(missing, TODAY)).toMatchObject({
      title: 'No diary yesterday on Victoria Gardens Ph 2',
      action: 'Add diary entry',
      link: { kind: 'new_entry', projectId: base.projectId },
    })
  })

  it('opens an open issue on the project’s Issues tab', () => {
    expect(siteQueueRow(issue, TODAY)).toMatchObject({
      title: 'Safety issue open 3 days · scaffold, Block B',
      due: { tone: 'rose', badge: 'Safety' },
      action: 'Open issue',
      link: { kind: 'issue', projectId: base.projectId, issueId: issue.issueId },
    })
  })

  it("merges slice 1's queue with the diary's by due date, then impact", () => {
    const late: ProjectQueueItem = {
      kind: 'milestone_late',
      ...base,
      due: '2026-11-29',
      tone: 'rose',
      milestoneId: base.projectId,
      milestoneName: 'Roof slab · Block C',
      days: 1,
    }
    const queue = pmQueue(
      { queue: { items: [late], total: 4 }, siteQueue: { items: [missing, issue], total: 2 } },
      TODAY,
      true,
    )
    expect(queue.rows.map((r) => r.key)).toEqual([
      `issue:${issue.issueId}`,
      `late:${base.projectId}`,
      `diary:${base.projectId}`,
    ])
    expect(queue.total).toBe(6)
    expect(
      pmQueue({ queue: { items: [late], total: 1 }, siteQueue: null }, TODAY, true).total,
    ).toBe(1)
  })

  it('words the On site today and Open issues tiles', () => {
    const onSite = {
      workersToday: 84,
      perProject: [],
      yesterdayWorkers: 79,
      delaysThisWeek: 2,
      entriesToday: 3,
    }
    expect(onSiteDetail(onSite)).toBe('Yesterday 79 · 2 delays this week')
    expect(onSiteDetail({ ...onSite, delaysThisWeek: 0 })).toBe(
      'Yesterday 79 · no delays this week',
    )
    expect(issuesDetail({ safety: 1, quality: 2, other: 0 })).toBe('1 safety, 2 quality')
  })
})
