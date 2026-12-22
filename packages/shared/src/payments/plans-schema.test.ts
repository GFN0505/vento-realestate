import { describe, expect, it } from 'vitest'
import { createPlanTemplateInput, updatePlanTemplateInput } from './plans-schema'

const base = { name: '24 months', depositMinPercent: '30', maxMonths: 24 }

describe('createPlanTemplateInput', () => {
  it('fills the defaults and stores percentages to 2 decimals', () => {
    expect(createPlanTemplateInput.parse(base)).toEqual({
      name: '24 months',
      depositMinPercent: '30.00',
      maxMonths: 24,
      priceChangePercent: '0.00',
      projectIds: 'all',
      isDefault: false,
    })
  })

  it('takes a price change from −20% to +30%, and stores −0 as 0', () => {
    const at = (p: string) => createPlanTemplateInput.safeParse({ ...base, priceChangePercent: p })
    expect(at('-20').success).toBe(true)
    expect(at('+30').data?.priceChangePercent).toBe('30.00')
    expect(at('-0').data?.priceChangePercent).toBe('0.00')
    expect(at('-20.01').error?.issues[0]?.message).toBe('Enter from -20% to +30%')
    expect(at('30.01').success).toBe(false)
  })

  it('asks for a deposit from 1% to 100%', () => {
    const at = (p: string) => createPlanTemplateInput.safeParse({ ...base, depositMinPercent: p })
    expect(at('0.99').error?.issues[0]?.message).toBe('Enter a percentage from 1 to 100')
    expect(at('100.01').success).toBe(false)
    expect(at('100').success).toBe(true)
  })

  it('makes 0 months an outright plan only with a 100% deposit', () => {
    const outright = { ...base, maxMonths: 0 }
    expect(createPlanTemplateInput.safeParse(outright).error?.issues[0]).toMatchObject({
      path: ['depositMinPercent'],
      message: '0 months and a 100% deposit makes an outright plan. Set the deposit to 100%.',
    })
    expect(
      createPlanTemplateInput.safeParse({ ...outright, depositMinPercent: '100' }).success,
    ).toBe(true)
  })

  it('refuses a short name, a hidden character and an empty project choice', () => {
    expect(createPlanTemplateInput.safeParse({ ...base, name: 'x' }).success).toBe(false)
    expect(createPlanTemplateInput.safeParse({ ...base, name: '24\tmonths' }).success).toBe(false)
    expect(createPlanTemplateInput.safeParse({ ...base, projectIds: [] }).success).toBe(false)
  })
})

describe('updatePlanTemplateInput', () => {
  it('needs the id and the version loaded', () => {
    expect(updatePlanTemplateInput.safeParse(base).success).toBe(false)
  })
})
