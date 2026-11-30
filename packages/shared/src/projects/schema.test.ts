import { describe, expect, it } from 'vitest'
import { addDays, lagosTodayIso } from './progress'
import {
  createProjectInput,
  markMilestoneDoneInput,
  reopenMilestoneInput,
  updateProgressInput,
  updateProjectInput,
} from './schema'

const ID = '01900000-0000-7000-8000-0000000000a1'
const idN = (n: number) => `01900000-0000-7000-8000-${String(n).padStart(12, '0')}`

const valid = {
  name: 'Victoria Gardens Phase 2',
  entityId: ID,
  type: 'residential_estate',
  state: 'Lagos',
  lga: 'eti-osa',
} as const

const messages = (r: { error?: { issues: { message: string }[] } }) =>
  r.error?.issues.map((i) => i.message) ?? []

describe('createProjectInput', () => {
  it('takes a project with no dates, areas or parcels, with the LGA as listed', () => {
    const parsed = createProjectInput.parse(valid)
    expect(parsed).toMatchObject({ lga: 'Eti-Osa', areas: [], parcelIds: [], area: null })
    expect(parsed.phases).toBeUndefined()
  })

  it('needs both dates or neither, in order', () => {
    expect(
      messages(createProjectInput.safeParse({ ...valid, plannedStartOn: '2026-01-01' })),
    ).toEqual(['Enter both dates, or neither for now'])
    const backwards = { ...valid, plannedStartOn: '2026-05-01', plannedHandoverOn: '2026-01-01' }
    expect(messages(createProjectInput.safeParse(backwards))).toEqual([
      'Enter a handover date on or after the start',
    ])
  })

  it("refuses a phase date outside the project's dates", () => {
    const r = createProjectInput.safeParse({
      ...valid,
      plannedStartOn: '2026-01-01',
      plannedHandoverOn: '2026-12-31',
      phases: [{ phase: 'site_prep', plannedStartOn: '2025-12-01', plannedEndOn: '2026-02-01' }],
    })
    expect(messages(r)).toEqual(['Keep phase dates between the planned start and handover'])
  })

  it('reserves Site-wide and refuses an area named twice', () => {
    expect(messages(createProjectInput.safeParse({ ...valid, areas: ['site-wide'] }))).toEqual([
      'Site-wide is always there. Name the area, e.g. Block A',
    ])
    expect(
      messages(createProjectInput.safeParse({ ...valid, areas: ['Block A', 'block a'] })),
    ).toEqual(['Name each area once'])
  })

  it('links up to 20 parcels', () => {
    const ids = Array.from({ length: 21 }, (_, i) => idN(i + 1))
    expect(messages(createProjectInput.safeParse({ ...valid, parcelIds: ids }))).toEqual([
      'Link up to 20 parcels',
    ])
    expect(createProjectInput.safeParse({ ...valid, parcelIds: ids.slice(0, 20) }).success).toBe(
      true,
    )
  })

  it('refuses an LGA that is not in the state', () => {
    expect(messages(createProjectInput.safeParse({ ...valid, lga: 'Epe', state: 'FCT' }))).toEqual([
      'Pick an LGA in FCT.',
    ])
  })
})

describe('updateProgressInput', () => {
  const base = { projectId: ID, expectedPlanVersion: 1 }

  it('moves in 5% steps', () => {
    const r = updateProgressInput.safeParse({ ...base, phases: [{ phaseId: ID, percent: 62 }] })
    expect(messages(r)).toEqual(['Use steps of 5%'])
    expect(
      updateProgressInput.safeParse({ ...base, phases: [{ phaseId: ID, percent: 75 }] }).success,
    ).toBe(true)
  })

  it('refuses an end before 100% and dates out of order', () => {
    const early = { phaseId: ID, percent: 80, actualEndOn: '2026-01-10' }
    expect(messages(updateProgressInput.safeParse({ ...base, phases: [early] }))).toEqual([
      'A phase ends only at 100%',
    ])
    const order = {
      phaseId: ID,
      percent: 100,
      actualStartOn: '2026-02-01',
      actualEndOn: '2026-01-10',
    }
    expect(messages(updateProgressInput.safeParse({ ...base, phases: [order] }))).toEqual([
      'Enter an end date on or after the start',
    ])
  })

  it('refuses a done date after today', () => {
    const tomorrow = addDays(lagosTodayIso(), 1)
    const r = updateProgressInput.safeParse({
      ...base,
      milestones: [{ id: ID, doneOn: tomorrow, evidenceFileIds: [] }],
    })
    expect(messages(r)).toEqual(['Enter a date on or before today.'])
  })
})

describe('milestone inputs', () => {
  it('takes up to 10 evidence files', () => {
    const ids = Array.from({ length: 11 }, (_, i) => idN(i + 1))
    const input = { id: ID, expectedPlanVersion: 1, doneOn: '2026-01-01', evidenceFileIds: ids }
    expect(messages(markMilestoneDoneInput.safeParse(input))).toEqual(['Add up to 10 files'])
  })

  it('asks what happened to reopen', () => {
    expect(
      messages(reopenMilestoneInput.safeParse({ id: ID, expectedPlanVersion: 1, reason: 'no' })),
    ).toEqual(['Say what happened, e.g. slab failed inspection'])
  })
})

describe('updateProjectInput', () => {
  it('checks dates only when both are sent', () => {
    expect(
      updateProjectInput.safeParse({ id: ID, expectedVersion: 1, plannedStartOn: '2026-01-01' })
        .success,
    ).toBe(true)
    const cleared = {
      id: ID,
      expectedVersion: 1,
      plannedStartOn: null,
      plannedHandoverOn: '2026-01-01',
    }
    expect(messages(updateProjectInput.safeParse(cleared))).toEqual([
      'Enter both dates, or neither for now',
    ])
  })
})
