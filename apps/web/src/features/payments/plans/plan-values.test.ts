import type { PlanTemplateRow } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { NEW_PLAN, parseNewPlan, parsePlanUpdate, samePlan, valuesFromPlan } from './plan-values'

const ID = '01900000-0000-7000-8000-000000000001'
const plan: PlanTemplateRow = {
  id: ID,
  name: '24 months',
  depositMinPercent: '30.00',
  maxMonths: 24,
  priceChangePercent: '-5.00',
  allProjects: true,
  projects: [],
  hiddenProjects: 0,
  isDefault: false,
  retiredAt: null,
  inUse: 0,
  version: 3,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
}

describe('the plan sheet values', () => {
  it('shows a stored plan as typed: whole percentages and a plain minus', () => {
    expect(valuesFromPlan(plan)).toMatchObject({
      depositMinPercent: '30',
      maxMonths: '24',
      priceChangePercent: '-5',
      projects: 'all',
    })
  })

  it('reads a new plan with the shared schema', () => {
    const parsed = parseNewPlan({ ...NEW_PLAN, name: ' 18 months ', maxMonths: '18' })
    expect(parsed.ok).toBe(true)
  })

  it('asks for a name, and whole months', () => {
    const parsed = parseNewPlan({ ...NEW_PLAN, maxMonths: '1.5' })
    expect(parsed.ok).toBe(false)
    if (parsed.ok) return
    expect(parsed.problems.name).toBe('Enter a name, like 24 months')
    expect(parsed.problems.maxMonths).toBe('Enter whole months, from 0 to 120')
  })

  it('says how to make an outright plan when months are 0 below a 100% deposit', () => {
    const parsed = parseNewPlan({ ...NEW_PLAN, name: 'Outright', maxMonths: '0' })
    expect(parsed.ok).toBe(false)
    if (parsed.ok) return
    expect(parsed.problems.depositMinPercent).toMatch(/0 months and a 100% deposit/)
  })

  it('sends an edit with the version it was loaded at', () => {
    const parsed = parsePlanUpdate(valuesFromPlan(plan), plan)
    expect(parsed).toMatchObject({ ok: true, input: { id: ID, expectedVersion: 3 } })
  })

  it('treats the same projects in another order as unchanged', () => {
    const a = { ...NEW_PLAN, projects: ['b', 'a'] }
    const b = { ...NEW_PLAN, projects: ['a', 'b'] }
    expect(samePlan(a, b)).toBe(true)
    expect(samePlan(a, { ...b, isDefault: true })).toBe(false)
  })
})
