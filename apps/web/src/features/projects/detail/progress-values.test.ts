import { describe, expect, it } from 'vitest'
import {
  initialDraft,
  isDirty,
  phaseLine,
  progressInput,
  savedToastText,
  stepPercent,
} from './progress-values'
import { need, projectFixture } from './project.fixture'

const TODAY = '2026-11-30'

describe('Update progress', () => {
  it('moves in 5% steps between 0 and 100', () => {
    expect(stepPercent(75, 1)).toBe(80)
    expect(stepPercent(0, -1)).toBe(0)
    expect(stepPercent(100, 1)).toBe(100)
  })

  it('says where the plan says a phase should be today', () => {
    const project = projectFixture()
    expect(phaseLine(need(project.phases[1]), 75)).toBe(
      'Superstructure · 75% · planned 70% by today',
    )
  })

  it('is clean until something changes', () => {
    const project = projectFixture()
    const draft = initialDraft(project, TODAY)
    expect(isDirty(project, draft)).toBe(false)
    const moved = {
      ...draft,
      phases: {
        ...draft.phases,
        [need(project.phases[1]).id]: { percent: 80, actualStartOn: '', actualEndOn: '' },
      },
    }
    expect(isDirty(project, moved)).toBe(true)
  })

  it('sends only the changed phases and the milestones ticked, with their evidence', () => {
    const project = projectFixture()
    const draft = initialDraft(project, TODAY)
    const superstructure = need(project.phases[1])
    const slab = need(project.milestones[0])
    const next = {
      phases: {
        ...draft.phases,
        [superstructure.id]: { ...need(draft.phases[superstructure.id]), percent: 80 },
      },
      milestones: { [slab.id]: { done: true, doneOn: TODAY } },
    }
    expect(progressInput(project, next, { [slab.id]: ['file-1'] })).toEqual({
      projectId: project.id,
      expectedPlanVersion: 7,
      phases: [{ phaseId: superstructure.id, percent: 80 }],
      milestones: [{ id: slab.id, doneOn: TODAY, evidenceFileIds: ['file-1'] }],
    })
    expect(savedToastText(project, next)).toBe('Progress saved · Superstructure 80%')
  })
})
