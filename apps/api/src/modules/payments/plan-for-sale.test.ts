import { buildSchedule } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createEntity,
  createMember,
  createOrganization,
  createPlanTemplate,
  createProject,
} from '@/test/factories'
import { type SaleChoices, saleScheduleInput, templateForSale } from './seam'

// The plan a sale must use (code review 2): Sales' create reads the stored template through the
// seam and builds the schedule from its values, never the browser's.

const choices: SaleChoices = {
  contractPrice: '85000000',
  currency: 'NGN',
  deposit: { by: 'percent', percent: '30' },
  months: 24,
  depositDueOn: '2026-12-14',
  charges: [],
}

describe('templateForSale', () => {
  it('returns a live template offered on the project', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const project = await createProject(tx, org)
      const t = await createPlanTemplate(tx, org, { name: '24 months', projectIds: [project.id] })
      const ctx = await contextFor(tx, org.owner, org)
      expect(await templateForSale(tx, ctx, project.id, t.id)).toMatchObject({ id: t.id })
    }))

  it('refuses a retired template with CONFLICT, and one not offered there with NOT_FOUND', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const project = await createProject(tx, org)
      const elsewhere = await createProject(tx, org, { name: 'Elsewhere' })
      const retired = await createPlanTemplate(tx, org, { name: 'Old', retired: true })
      const other = await createPlanTemplate(tx, org, {
        name: 'Lekki only',
        projectIds: [elsewhere.id],
      })
      const ctx = await contextFor(tx, org.owner, org)
      await expect(templateForSale(tx, ctx, project.id, retired.id)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'template_retired' },
      })
      await expect(templateForSale(tx, ctx, project.id, other.id)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))

  it('answers not found for another organization’s template or a project out of scope', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const parkview = await createEntity(tx, org)
      const victoria = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
      const mine = await createProject(tx, org, { entityId: parkview.id, name: 'Parkview' })
      const theirs = await createProject(tx, org, { entityId: victoria.id })
      const foreign = await createPlanTemplate(tx, await createOrganization(tx))
      const t = await createPlanTemplate(tx, org)
      const grace = await createMember(tx, org, { role: 'sales', entityIds: [parkview.id] })
      const ctx = await contextFor(tx, grace.user, org)
      await expect(templateForSale(tx, ctx, mine.id, foreign.id)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(templateForSale(tx, ctx, theirs.id, t.id)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))
})

describe('saleScheduleInput', () => {
  it('takes the minimum and the months cap from the stored template, not the client', () => {
    const template = { depositMinPercent: '40.00', maxMonths: 12, priceChangePercent: '12.00' }
    const sneaky = { ...choices, depositMinPercent: '1', maxMonths: 120 } as SaleChoices
    const { input, priceChangePercent } = saleScheduleInput(template, sneaky)
    expect(input).toMatchObject({ depositMinPercent: '40.00', maxMonths: 12 })
    expect(priceChangePercent).toBe('12.00')
    expect(buildSchedule(input).errors.map((e) => e.field)).toEqual(['deposit'])
  })

  it('refuses choices the shared rules refuse, with their words', () => {
    const template = { depositMinPercent: '30.00', maxMonths: 24, priceChangePercent: '0.00' }
    expect(() => saleScheduleInput(template, { ...choices, depositDueOn: '9999-01-01' })).toThrow(
      expect.objectContaining({
        code: 'BAD_REQUEST',
        message: 'Pick a date within 10 years of today.',
        data: { reason: 'schedule_invalid' },
      }),
    )
  })
})
