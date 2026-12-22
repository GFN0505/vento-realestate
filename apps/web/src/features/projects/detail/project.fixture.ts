import type { MilestoneRow, ProjectDetail, ProjectPhaseRow } from '@vento/shared'

/** Victoria Gardens Phase 2, as the golden thread seeds it (plan §9), for unit tests. */

const id = (n: number) => `0193a000-0000-7000-8000-${String(n).padStart(12, '0')}`

export const phase = (n: number, overrides: Partial<ProjectPhaseRow>): ProjectPhaseRow => ({
  id: id(100 + n),
  phase: 'site_prep',
  plannedStartOn: null,
  plannedEndOn: null,
  actualStartOn: null,
  actualEndOn: null,
  percentComplete: 0,
  plannedPercentToday: '0.00',
  budget: null,
  ...overrides,
})

export const milestone = (n: number, overrides: Partial<MilestoneRow>): MilestoneRow => ({
  id: id(200 + n),
  phaseId: id(103),
  name: 'Roof slab · Block C',
  plannedOn: '2026-11-18',
  forecastOn: '2026-11-18',
  doneOn: null,
  doneBy: null,
  status: 'late',
  daysLate: 12,
  afterHandover: false,
  evidence: [],
  ...overrides,
})

export function projectFixture(overrides: Partial<ProjectDetail> = {}): ProjectDetail {
  return {
    id: id(1),
    name: 'Victoria Gardens Phase 2',
    type: 'residential_estate',
    status: 'in_construction',
    entity: { id: id(2), name: 'Victoria Gardens Dev. Ltd' },
    location: { state: 'Lagos', lga: 'Eti-Osa', area: 'Ajah' },
    currentPhase: 'superstructure',
    progressPercent: '46.00',
    plannedPercent: '52.00',
    schedule: { behind: true, daysBehind: 12 },
    nextMilestone: null,
    manager: { memberId: id(3), name: 'Kunle Ojo' },
    plannedHandoverOn: '2027-07-28',
    archivedAt: null,
    budget: null,
    costs: null,
    version: 3,
    planVersion: 7,
    plannedStartOn: '2026-02-03',
    plannedUnits: 60,
    units: null,
    areas: [{ id: id(4), name: 'Block A' }],
    phases: [
      phase(1, {
        phase: 'site_prep',
        plannedStartOn: '2026-02-03',
        plannedEndOn: '2026-03-01',
        percentComplete: 100,
        plannedPercentToday: '100.00',
      }),
      phase(3, {
        phase: 'superstructure',
        plannedStartOn: '2026-06-01',
        plannedEndOn: '2027-01-31',
        percentComplete: 75,
        plannedPercentToday: '70.00',
      }),
      phase(4, {
        phase: 'roofing',
        plannedStartOn: '2027-02-01',
        plannedEndOn: '2027-07-28',
        percentComplete: 0,
        plannedPercentToday: '0.00',
      }),
    ],
    milestones: [milestone(1, {})],
    parcels: { items: [], hiddenCount: 0 },
    banners: [],
    can: { edit: true, delete: true, linkParcels: true, changeStatus: true },
    nextStatuses: [],
    readOnly: null,
    ...overrides,
  }
}

/** A test's row that must be there (no non-null assertions). */
export function need<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('Expected a value in the fixture')
  return value
}
