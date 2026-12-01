import { describe, expect, it } from 'vitest'
import { DEFAULT_PHASE_WEIGHTS, PROJECT_PHASES, type ProjectPhase } from './catalog'
import {
  addDays,
  behindByPoints,
  canMoveStatus,
  currentPhaseOf,
  daysBetween,
  milestoneDaysLate,
  milestoneStatus,
  nextStatuses,
  phasePlannedPercent,
  phaseWeights,
  plannedPercent,
  projectPercent,
  scheduleOf,
  suggestPhaseDates,
  unweightedPhases,
} from './progress'

const at = (pairs: [ProjectPhase, number][]) =>
  pairs.map(([phase, percentComplete]) => ({ phase, percentComplete, budget: '0.00' }))

const SEED = at([
  ['site_prep', 100],
  ['substructure', 100],
  ['superstructure', 75],
  ['roofing', 20],
  ['mep', 10],
  ['finishing', 0],
  ['external_works', 0],
  ['handover', 0],
])

describe('project %', () => {
  it('has default weights that sum to 100', () => {
    expect(Object.values(DEFAULT_PHASE_WEIGHTS).reduce((a, b) => a + b, 0)).toBe(100)
  })

  it("gives the golden thread's 46.00%", () => {
    expect(projectPercent(SEED)).toBe('46.00')
  })

  it('normalises over the phases present when one is removed', () => {
    const withoutExternal = SEED.filter((p) => p.phase !== 'external_works')
    // 4600 / 93 = 49.462…
    expect(projectPercent(withoutExternal)).toBe('49.46')
    expect(projectPercent(at([['roofing', 100]]))).toBe('100.00')
  })

  it('adds in decimals, never floats', () => {
    // 0.1 + 0.2 style: 3 × 15% of weight 10/30 would drift as floats.
    const phases = at([
      ['site_prep', 15],
      ['substructure', 15],
      ['external_works', 15],
    ])
    expect(projectPercent(phases)).toBe('15.00')
    expect(projectPercent([])).toBe('0.00')
  })
})

describe('weights by budget (decision 0034)', () => {
  const budgeted = (pairs: [ProjectPhase, number, string][]) =>
    pairs.map(([phase, percentComplete, budget]) => ({ phase, percentComplete, budget }))

  it('uses the default weights without a BoQ', () => {
    const phases = budgeted([
      ['site_prep', 100, '0.00'],
      ['superstructure', 0, '0.00'],
    ])
    expect(phaseWeights(phases).get('site_prep')?.toString()).toBe('5')
    // 5 ÷ 35.
    expect(projectPercent(phases)).toBe('14.29')
    expect(unweightedPhases(phases)).toEqual([])
  })

  it('weighs each phase by its budget once the BoQ total is above 0', () => {
    const phases = budgeted([
      ['site_prep', 100, '100000000.00'],
      ['superstructure', 50, '300000000.00'],
      ['handover', 0, '0.00'],
    ])
    // (100 × 100m + 50 × 300m) ÷ 400m; handover weighs 0.
    expect(projectPercent(phases)).toBe('62.50')
    expect(phaseWeights(phases).get('handover')?.toString()).toBe('0')
    expect(unweightedPhases(phases)).toEqual(['handover'])
  })

  it('keeps the seeded 46% when budgets follow the default proportions', () => {
    const shares: Record<ProjectPhase, string> = {
      site_prep: '155000000.00',
      substructure: '465000000.00',
      superstructure: '930000000.00',
      roofing: '310000000.00',
      mep: '465000000.00',
      finishing: '465000000.00',
      external_works: '217000000.00',
      handover: '93000000.00',
    }
    expect(projectPercent(SEED.map((p) => ({ ...p, budget: shares[p.phase] })))).toBe('46.00')
  })

  it('weights planned % the same way', () => {
    const phases = [
      {
        phase: 'site_prep' as const,
        plannedStartOn: '2026-01-01',
        plannedEndOn: '2026-01-10',
        budget: '100.00',
      },
      {
        phase: 'superstructure' as const,
        plannedStartOn: null,
        plannedEndOn: null,
        budget: '300.00',
      },
    ]
    expect(plannedPercent(phases, '2026-02-01')).toBe('25.00')
  })
})

describe('planned % by today', () => {
  const phase = { plannedStartOn: '2026-11-01', plannedEndOn: '2026-11-10' }

  it('is 0 before the start, linear mid-phase and 100 after the end', () => {
    expect(phasePlannedPercent(phase, '2026-10-30')).toBe('0.00')
    expect(phasePlannedPercent(phase, '2026-11-06')).toBe('50.00')
    expect(phasePlannedPercent(phase, '2026-11-11')).toBe('100.00')
  })

  it('counts a phase without dates as 0 and handles one-day phases', () => {
    expect(phasePlannedPercent({ plannedStartOn: null, plannedEndOn: null }, '2026-11-06')).toBe(
      '0.00',
    )
    const day = { plannedStartOn: '2026-11-06', plannedEndOn: '2026-11-06' }
    expect(phasePlannedPercent(day, '2026-11-06')).toBe('0.00')
    expect(phasePlannedPercent(day, '2026-11-07')).toBe('100.00')
  })

  it('weights phases as the project % does', () => {
    const phases = [
      {
        phase: 'site_prep' as const,
        plannedStartOn: '2026-01-01',
        plannedEndOn: '2026-01-10',
        budget: '0.00',
      },
      {
        phase: 'superstructure' as const,
        plannedStartOn: null,
        plannedEndOn: null,
        budget: '0.00',
      },
    ]
    // 5 × 1 ÷ 35
    expect(plannedPercent(phases, '2026-02-01')).toBe('14.29')
  })
})

describe('behind schedule', () => {
  it('is behind at 10.00 points and not at 9.99', () => {
    expect(behindByPoints('40.00', '50.00')).toBe(true)
    expect(behindByPoints('40.01', '50.00')).toBe(false)
  })

  it('is behind with a late milestone alone, naming its days', () => {
    const late = { plannedOn: '2026-11-18', forecastOn: '2026-11-18', doneOn: null }
    expect(
      scheduleOf({ projectPercent: '50.00', plannedPercent: '50.00' }, [late], '2026-11-30'),
    ).toEqual({ behind: true, daysBehind: 12 })
    expect(
      scheduleOf({ projectPercent: '50.00', plannedPercent: '55.00' }, [], '2026-11-30'),
    ).toEqual({ behind: false, daysBehind: null })
  })
})

describe('milestone status', () => {
  const today = '2026-11-30'
  const m = (plannedOn: string, forecastOn = plannedOn, doneOn: string | null = null) => ({
    plannedOn,
    forecastOn,
    doneOn,
  })

  it('works out each status', () => {
    expect(milestoneStatus(m('2026-11-01', '2026-11-01', '2026-11-02'), today)).toBe('done')
    expect(milestoneStatus(m('2026-11-29'), today)).toBe('late')
    expect(milestoneStatus(m('2026-12-05'), today)).toBe('due_soon')
    expect(milestoneStatus(m('2027-01-05'), today)).toBe('scheduled')
  })

  it('is due soon at day 7 and scheduled at day 8', () => {
    expect(milestoneStatus(m(addDays(today, 7)), today)).toBe('due_soon')
    expect(milestoneStatus(m(addDays(today, 8)), today)).toBe('scheduled')
  })

  it('is late before the planned date when the forecast is after it', () => {
    const slipped = m('2026-12-20', '2026-12-30')
    expect(milestoneStatus(slipped, today)).toBe('late')
    expect(milestoneDaysLate(slipped, today)).toBe(10)
  })

  it('counts days late from the planned date to today or the forecast', () => {
    expect(milestoneDaysLate(m('2026-11-18'), today)).toBe(12)
    expect(milestoneDaysLate(m('2026-11-18', '2026-12-12'), today)).toBe(24)
    expect(milestoneDaysLate(m('2026-12-18'), today)).toBeNull()
  })
})

describe('suggested phase dates', () => {
  it('covers start to handover exactly with consecutive spans', () => {
    const spans = suggestPhaseDates('2026-01-01', '2026-12-31', [...PROJECT_PHASES])
    expect(spans[0]?.plannedStartOn).toBe('2026-01-01')
    expect(spans.at(-1)?.plannedEndOn).toBe('2026-12-31')
    for (let i = 1; i < spans.length; i++) {
      expect(addDays(spans[i - 1]?.plannedEndOn ?? '', 1)).toBe(spans[i]?.plannedStartOn)
    }
    const days = spans.map((s) => daysBetween(s.plannedStartOn, s.plannedEndOn) + 1)
    expect(days.reduce((a, b) => a + b, 0)).toBe(365)
    // 365 × weight ÷ 100, floored; the five largest remainders take the spare days.
    expect(days).toEqual([18, 55, 109, 36, 55, 55, 26, 11])
  })

  it('spreads the removed phases’ time over the rest', () => {
    const spans = suggestPhaseDates('2026-01-01', '2026-01-10', ['handover', 'site_prep'])
    expect(spans.map((s) => s.phase)).toEqual(['site_prep', 'handover'])
    expect(spans).toEqual([
      { phase: 'site_prep', plannedStartOn: '2026-01-01', plannedEndOn: '2026-01-06' },
      { phase: 'handover', plannedStartOn: '2026-01-07', plannedEndOn: '2026-01-10' },
    ])
  })

  it('keeps every phase on the day of a one-day project', () => {
    const spans = suggestPhaseDates('2026-03-03', '2026-03-03', [...PROJECT_PHASES])
    for (const s of spans)
      expect([s.plannedStartOn, s.plannedEndOn]).toEqual(['2026-03-03', '2026-03-03'])
  })
})

describe('status moves', () => {
  it('moves one step, or from planning straight to construction', () => {
    expect(canMoveStatus('planning', 'approved')).toBe(true)
    expect(canMoveStatus('planning', 'in_construction')).toBe(true)
    expect(canMoveStatus('planning', 'completed')).toBe(false)
    expect(canMoveStatus('handed_over', 'completed')).toBe(true)
  })

  it('offers forward moves first and asks to confirm completing unfinished phases', () => {
    expect(nextStatuses('planning', [])).toEqual([
      { status: 'approved', label: 'Mark approved', needsConfirm: false },
      { status: 'in_construction', label: 'Start construction', needsConfirm: false },
    ])
    expect(nextStatuses('in_construction', [{ percentComplete: 90 }])).toEqual([
      { status: 'completed', label: 'Mark completed', needsConfirm: true },
      { status: 'approved', label: 'Back to approved', needsConfirm: false },
    ])
  })

  it('names the first phase under 100%', () => {
    expect(currentPhaseOf(SEED)).toBe('superstructure')
    expect(currentPhaseOf(at([['site_prep', 100]]))).toBeNull()
  })
})
