import { describe, expect, it } from 'vitest'
import { projectActivityLine } from './projects-activity'

describe("a project's Activity", () => {
  it('says a progress save as the phase and its move', () => {
    const line = projectActivityLine({
      action: 'projects.progress.updated',
      metadata: { phaseLabel: 'Superstructure' },
      before: { percent: 60, actualStartOn: '2026-06-01', actualEndOn: null },
      after: { percent: 75, actualStartOn: '2026-06-01', actualEndOn: null },
    })
    expect(line).toEqual({ what: 'Superstructure 60% → 75%', changes: [] })
  })

  it('says a new milestone with its phase and due date', () => {
    const line = projectActivityLine({
      action: 'projects.milestone.created',
      metadata: { milestoneName: 'Roof slab · Block C' },
      before: null,
      after: {
        name: 'Roof slab · Block C',
        phase: 'Roofing',
        plannedOn: '2026-11-18',
        forecastOn: '2026-11-18',
      },
    })
    expect(line).toEqual({
      what: 'Roof slab · Block C added to Roofing, due 18 Nov 2026',
      changes: [],
    })
  })

  it('lists only what changed, starts before ends', () => {
    const line = projectActivityLine({
      action: 'projects.progress.updated',
      metadata: { phaseLabel: 'Roofing' },
      before: { percent: 95, actualEndOn: null, actualStartOn: '2026-10-01' },
      after: { percent: 100, actualEndOn: '2026-11-30', actualStartOn: '2026-10-02' },
    })
    expect(line.what).toBe('Roofing 95% → 100%')
    expect(line.changes.map((c) => c.label)).toEqual(['Actual start', 'Actual end'])
  })

  it('keeps the plain words for events without a sentence', () => {
    const line = projectActivityLine({
      action: 'projects.project.archived',
      metadata: null,
      before: null,
      after: null,
    })
    expect(line.what).toBe('Archived the project')
  })
})
