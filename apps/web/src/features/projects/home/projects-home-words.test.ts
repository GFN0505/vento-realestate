import type { ProcurementQueueItem, ProjectQueueItem, SiteQueueItem } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { posInApprovalDetail, procurementQueueRow } from './procurement-home-words'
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

  it('turns a waiting request into Raise PO from it, rose once its needed-by is past', () => {
    const item: ProcurementQueueItem = {
      kind: 'request_waiting',
      ...base,
      due: '2026-11-28',
      tone: 'rose',
      requestId: base.projectId,
      reference: 'MR-0012',
      summary: '2,000 bag · Cement 42.5R',
      lineCount: 1,
    }
    expect(procurementQueueRow(item, TODAY)).toMatchObject({
      title: 'MR-0012 waiting for a PO',
      meta: '2,000 bag · Cement 42.5R · Victoria Gardens Phase 2',
      due: { text: 'Needed by 28 Nov', tone: 'rose', badge: 'Late' },
      action: 'Raise PO',
      link: { kind: 'raise_po', projectId: base.projectId, requestId: base.projectId },
    })
  })

  it('offers Receive goods on a delivery due today, and its PO to those who cannot receive', () => {
    const item: ProcurementQueueItem = {
      kind: 'delivery_due',
      ...base,
      due: TODAY,
      tone: 'amber',
      poId: base.projectId,
      reference: 'PO-0007',
      vendorName: 'BUA Distributors Ltd',
      summary: '2,000 bag · Cement 42.5R',
    }
    expect(procurementQueueRow(item, TODAY, true)).toMatchObject({
      title: 'Delivery due today · PO-0007, 2,000 bag · Cement 42.5R',
      meta: 'BUA Distributors Ltd · Victoria Gardens Phase 2',
      due: { text: 'Today', badge: 'Delivery' },
      action: 'Receive goods',
      link: { kind: 'receive', poId: base.projectId },
    })
    expect(procurementQueueRow(item, TODAY, false)).toMatchObject({
      action: 'Open PO',
      link: { kind: 'po', poId: base.projectId },
    })
  })

  it('names who rejected a PO, and says when a registration expires or has expired', () => {
    const rejected: ProcurementQueueItem = {
      kind: 'po_rejected',
      ...base,
      due: '2026-11-29',
      tone: 'amber',
      poId: base.projectId,
      reference: 'PO-0007',
      outcome: 'rejected',
      byName: 'Aisha Bello',
    }
    expect(procurementQueueRow(rejected, TODAY)).toMatchObject({
      title: 'PO-0007 rejected by Aisha Bello',
      action: 'Open PO',
    })
    const expiring: ProcurementQueueItem = {
      kind: 'registration_expiring',
      due: '2026-12-17',
      tone: 'amber',
      vendorId: base.projectId,
      vendorName: 'Ikeja Piling',
      body: 'COREN',
      expiresOn: '2026-12-17',
      days: 17,
    }
    expect(procurementQueueRow(expiring, TODAY)).toMatchObject({
      title: "Ikeja Piling's COREN expires in 17 days",
      action: 'Open vendor',
      link: { kind: 'vendor', vendorId: base.projectId },
    })
    expect(procurementQueueRow({ ...expiring, days: -3 }, TODAY).title).toBe(
      "Ikeja Piling's COREN expired 3 days ago",
    )
  })

  it("merges purchasing's items into the PM's queue by due date and counts them", () => {
    const request: ProcurementQueueItem = {
      kind: 'request_waiting',
      ...base,
      due: '2026-12-01',
      tone: 'amber',
      requestId: base.projectId,
      reference: 'MR-0012',
      summary: '2,000 bag · Cement 42.5R',
      lineCount: 1,
    }
    const { rows, total } = pmQueue(
      {
        queue: { items: [], total: 0 },
        siteQueue: null,
        procurement: {
          inApproval: { count: 0, total: '0.00', focus: null },
          queue: { items: [request], total: 3 },
          deliveriesToday: [],
        },
      },
      TODAY,
      true,
    )
    expect(rows.map((r) => r.action)).toEqual(['Raise PO'])
    expect(total).toBe(3)
  })

  it('says who holds the POs in approval', () => {
    const focus = { poId: base.projectId, reference: 'PO-0007', waitingOn: 'Olumide Bankole' }
    expect(posInApprovalDetail({ count: 0, total: '0.00', focus: null })).toBe('Nothing waiting')
    expect(posInApprovalDetail({ count: 1, total: '21070000.00', focus })).toBe(
      'PO-0007 with Olumide Bankole',
    )
    expect(
      posInApprovalDetail({
        count: 3,
        total: '41000000.00',
        focus: { ...focus, reference: 'PO-0005', waitingOn: 'Finance' },
      }),
    ).toBe('3 POs · oldest PO-0005 with Finance')
  })
})
