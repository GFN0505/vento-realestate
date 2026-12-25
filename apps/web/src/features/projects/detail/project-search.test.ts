import { describe, expect, it } from 'vitest'
import { validateProjectSearch } from './project-search'

const ID = '0193a000-0000-7000-8000-000000000001'

describe("a project's address", () => {
  it('keeps the sheet, and a milestone only with the milestone sheet', () => {
    expect(validateProjectSearch({ sheet: 'milestone', milestone: ID })).toMatchObject({
      sheet: 'milestone',
      milestone: ID,
    })
    expect(validateProjectSearch({ sheet: 'progress', milestone: ID }).milestone).toBeUndefined()
  })

  it('drops unknown tabs, sheets and ids', () => {
    expect(
      validateProjectSearch({ tab: 'payroll', sheet: 'po', milestone: 'x', page: 'a' }),
    ).toEqual({
      tab: undefined,
      sheet: undefined,
      milestone: undefined,
      page: undefined,
    })
    expect(validateProjectSearch({ tab: 'activity' }).tab).toBe('activity')
  })

  it('keeps the diary and issues sheets and filters only on their tab', () => {
    expect(
      validateProjectSearch({ tab: 'diary', entry: ID, filter: 'delays', listPage: '2' }),
    ).toMatchObject({ tab: 'diary', entry: ID, filter: 'delays', listPage: 2 })
    expect(
      validateProjectSearch({ tab: 'issues', issue: ID, status: 'resolved', type: 'safety' }),
    ).toMatchObject({ tab: 'issues', issue: ID, status: 'resolved', type: 'safety' })
    expect(validateProjectSearch({ entry: ID, issue: ID, filter: 'delays' })).toMatchObject({
      entry: undefined,
      issue: undefined,
      filter: undefined,
    })
  })

  it('keeps the BoQ chip, search, page and item sheet only on the BoQ tab', () => {
    expect(
      validateProjectSearch({ tab: 'boq', phase: ID, q: ' cement ', listPage: '3', item: ID }),
    ).toMatchObject({ tab: 'boq', phase: ID, q: 'cement', listPage: 3, item: ID })
    expect(validateProjectSearch({ tab: 'boq', item: 'new' }).item).toBe('new')
    expect(validateProjectSearch({ tab: 'boq', item: 'old', phase: 'x' })).toMatchObject({
      item: undefined,
      phase: undefined,
    })
    expect(validateProjectSearch({ tab: 'budget', phase: ID, item: ID, q: 'x' })).toMatchObject({
      tab: 'budget',
      phase: undefined,
      item: undefined,
      q: undefined,
    })
  })

  it('opens the import history from ?imports=1 on the BoQ tab only', () => {
    expect(validateProjectSearch({ tab: 'boq', imports: 1 }).imports).toBe(true)
    expect(validateProjectSearch({ tab: 'boq', imports: '1' }).imports).toBe(true)
    expect(validateProjectSearch({ tab: 'budget', imports: 1 }).imports).toBeUndefined()
  })

  it('opens Supersede original budget from ?supersede=1 on the Budget vs actual tab only', () => {
    expect(validateProjectSearch({ tab: 'budget', supersede: '1' }).supersede).toBe(true)
    expect(validateProjectSearch({ tab: 'boq', supersede: 1 }).supersede).toBeUndefined()
    expect(validateProjectSearch({ tab: 'budget', supersede: 'yes' }).supersede).toBeUndefined()
  })

  it('keeps the PO chip, page and request sheet only on the Purchases tab', () => {
    expect(
      validateProjectSearch({ tab: 'purchases', pos: 'waiting', listPage: '2', request: ID }),
    ).toMatchObject({ tab: 'purchases', pos: 'waiting', listPage: 2, request: ID })
    expect(validateProjectSearch({ tab: 'purchases', request: 'new' }).request).toBe('new')
    expect(
      validateProjectSearch({ tab: 'purchases', pos: 'resolved', request: 'x' }),
    ).toMatchObject({ pos: undefined, request: undefined })
    expect(validateProjectSearch({ tab: 'issues', pos: 'waiting', request: ID })).toMatchObject({
      pos: undefined,
      request: undefined,
    })
  })

  it('keeps the unit sheet and Add units only on the Units tab (Sales)', () => {
    const unit = '01900000-0000-7000-8000-000000000001'
    expect(validateProjectSearch({ tab: 'units', unit, units: 'edit' })).toMatchObject({
      tab: 'units',
      unit,
      units: 'edit',
    })
    expect(validateProjectSearch({ tab: 'units', units: 'add' }).units).toBe('add')
    expect(validateProjectSearch({ tab: 'units', units: 'price-sheet' }).units).toBe('price-sheet')
    expect(validateProjectSearch({ tab: 'units', units: 'edit' }).units).toBeUndefined()
    expect(validateProjectSearch({ tab: 'boq', unit, units: 'add' })).toMatchObject({
      unit: undefined,
      units: undefined,
    })
  })

  it('keeps an Ask link’s activity=1 beside the Activity tab, and nothing else for it', () => {
    expect(validateProjectSearch({ tab: 'activity', activity: 1 })).toMatchObject({
      tab: 'activity',
      activity: 1,
    })
    expect(validateProjectSearch({ activity: '1' }).activity).toBe(1)
    expect(validateProjectSearch({ activity: 'yes' }).activity).toBeUndefined()
  })
})
