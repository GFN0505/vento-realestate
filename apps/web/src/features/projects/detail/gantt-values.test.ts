import { describe, expect, it } from 'vitest'
import { ganttOf, labelWidth } from './gantt-values'
import { need, phase, projectFixture } from './project.fixture'

describe('the Gantt-lite', () => {
  it('places planned bars across the project span, with a today line', () => {
    const gantt = ganttOf(projectFixture(), '2026-11-30')
    const first = need(gantt.bars[0])
    expect(first.planned?.left).toBe(0)
    expect(gantt.today).toBeGreaterThan(50)
    expect(gantt.today).toBeLessThan(60)
    expect(gantt.months.length).toBeGreaterThan(5)
  })

  it('turns amber only when a phase is 10 points or more behind its plan', () => {
    const project = projectFixture({
      phases: [
        phase(1, {
          phase: 'superstructure',
          plannedStartOn: '2026-06-01',
          plannedEndOn: '2027-01-31',
          percentComplete: 60,
          plannedPercentToday: '70.00',
        }),
        phase(2, {
          phase: 'roofing',
          plannedStartOn: '2027-02-01',
          plannedEndOn: '2027-07-28',
          percentComplete: 55,
          plannedPercentToday: '64.99',
        }),
      ],
    })
    const [superstructure, roofing] = ganttOf(project, '2026-11-30').bars
    expect(superstructure?.behind).toBe(true)
    expect(roofing?.behind).toBe(false)
  })

  it('says each phase in words', () => {
    const [, superstructure] = ganttOf(projectFixture(), '2026-11-30').bars
    expect(superstructure?.text).toBe(
      'Superstructure · 75% · planned 70% by today · 1 Jun 2026 to 31 Jan 2027',
    )
  })

  it('leaves phases without dates off the timeline', () => {
    const project = projectFixture({
      plannedStartOn: null,
      plannedHandoverOn: null,
      phases: [phase(1, {})],
    })
    const gantt = ganttOf(project, '2026-11-30')
    expect(gantt.bars[0]?.planned).toBeNull()
    expect(gantt.today).toBeNull()
  })

  it('leaves out a month label that would run into the one before it', () => {
    const project = projectFixture({
      plannedStartOn: '2026-01-01',
      plannedHandoverOn: '2027-12-31',
    })
    const { months } = ganttOf(project, '2026-11-30')
    for (let i = 1; i < months.length; i += 1) {
      const prev = months[i - 1]
      const label = need(months[i])
      expect(label.left).toBeGreaterThanOrEqual(need(prev).left + labelWidth(need(prev).label))
    }
    expect(months.at(-1)?.left ?? 0).toBeLessThanOrEqual(
      100 - labelWidth(months.at(-1)?.label ?? ''),
    )
  })
})
