import { describe, expect, it } from 'vitest'
import {
  milestoneBadge,
  milestoneDates,
  percentText,
  projectBadge,
  projectsSummaryLine,
  scheduleChip,
} from './project-words'

const TODAY = '2026-11-30'

describe("Projects' words", () => {
  it('writes the subtitle from the counts', () => {
    expect(projectsSummaryLine({ active: 4, inConstruction: 3, planning: 1, behind: 1 })).toBe(
      '4 projects · 3 in construction · 1 in planning · 1 behind',
    )
    expect(projectsSummaryLine({ active: 1, inConstruction: 0, planning: 1, behind: 0 })).toBe(
      '1 project · 1 in planning',
    )
  })

  it('reads the schedule chip', () => {
    expect(scheduleChip({ behind: true, daysBehind: 12 })).toEqual({
      label: 'Behind · 12 days',
      tone: 'amber',
    })
    expect(scheduleChip({ behind: true, daysBehind: null })).toEqual({
      label: 'Behind schedule',
      tone: 'amber',
    })
    expect(scheduleChip({ behind: false, daysBehind: null })).toEqual({
      label: 'On track',
      tone: 'blue',
    })
  })

  it('lets archived win over the status', () => {
    expect(
      projectBadge({ status: 'in_construction', archivedAt: '2026-11-01T00:00:00Z' }).label,
    ).toBe('Archived')
    expect(projectBadge({ status: 'completed', archivedAt: null })).toEqual({
      label: 'Completed',
      tone: 'emerald',
    })
  })

  it('shows a moved forecast and days late', () => {
    expect(milestoneDates({ plannedOn: '2026-11-30', forecastOn: '2026-12-12' }, TODAY)).toBe(
      '30 Nov → 12 Dec',
    )
    expect(
      milestoneDates(
        { plannedOn: '2026-05-28', forecastOn: '2026-05-28', doneOn: '2026-05-28' },
        TODAY,
      ),
    ).toBe('Done 28 May 2026')
    expect(milestoneBadge({ status: 'late', daysLate: 12 }).label).toBe('12 days late')
  })

  it('writes percentages as whole numbers', () => {
    expect(percentText('46.00')).toBe('46%')
    expect(percentText('47.50')).toBe('48%')
    expect(percentText('99.60')).toBe('99%')
    expect(percentText('100.00')).toBe('100%')
  })
})
